# Retouch on this Mac (Effects → Face → Retouch): the person's own face restored by GFPGAN 1.4 (sharper eyes, smoother
# skin), mixed in at --strength inside the person's own face outline (a face parser, BiSeNet: no hair, ears or background
# from the restorer), and the face points filtered over time (One-Euro) so nothing shimmers. Faces are found and aligned
# by Apple Vision (the lipmarks helper); the models run on ONNX Runtime + Core ML (Neural Engine / GPU). One face is
# followed: frames where Vision reports another person count as lost and are carried by optical flow.
# The file keeps its old name; the face swap that shared it was removed from Gaziyav (WISHES 121). Usage:
#   python local-faceswap.py --models <LocalRetouch dir> --lipmarks <bin> --ffmpeg <bin> --look retouch \
#     [--strength 0..1] --video clip.mp4 --out out.mp4 [--cpu]
# Prints "STATUS"/"PROGRESS" lines; "ERROR <text>" and exit 1 on failure.
import argparse, collections, json, math, os, queue, re, subprocess, sys, time
from contextlib import chdir
from concurrent.futures import ThreadPoolExecutor

p = argparse.ArgumentParser()
for a in ("models", "lipmarks", "ffmpeg", "video", "out"):
    p.add_argument("--" + a, required=True)
p.add_argument("--look", default="retouch", choices=["retouch"], help="retouch: the person's own face restored")
p.add_argument("--cpu", action="store_true", help="no Core ML (the fallback when Core ML fails on this Mac)")
p.add_argument("--strength", type=float, default=0.7, help="retouch: how much of the restored face (0-1)")
args = p.parse_args()


def say(kind, text):
    print(f"{kind} {text}", flush=True)


def fail(text):
    say("ERROR", text)
    sys.exit(1)


import cv2, numpy as np  # noqa: E402
import onnxruntime as ort  # noqa: E402

ort.set_default_logger_severity(3)

# The FFHQ (GFPGAN) crop's five-point template (fractions of the crop).
FFHQ_512 = np.array([[0.37691676, 0.46864664], [0.62285697, 0.46912813], [0.50123859, 0.61331904], [0.39308822, 0.72541100], [0.61150205, 0.72490465]])
# Face parser classes kept: skin, brows, eyes, glasses, nose, mouth, lips (not hair, ears, neck, clothes).
FACE_CLASSES = [1, 2, 3, 4, 5, 6, 10, 11, 12, 13]

# Each model on the unit it runs best and safely on (measured on M1 Pro).
UNITS = {
    "gfpgan_1.4.onnx": ("MLProgram", "CPUAndGPU"),
    "bisenet_resnet_34.onnx": ("NeuralNetwork", "ALL"),
}


def session(name):
    path = os.path.join(args.models, name)
    if not os.path.exists(path):
        fail(f"the Retouch model isn't installed ({name})")
    opts = ort.SessionOptions()
    opts.log_severity_level = 3
    if args.cpu:
        return ort.InferenceSession(path, opts, providers=["CPUExecutionProvider"])
    fmt, units = UNITS[name]
    o = {"ModelFormat": fmt, "MLComputeUnits": units}
    stable = False
    if fmt == "MLProgram":
        cache = os.path.abspath(os.path.join(args.models, "coreml-cache", units))
        os.makedirs(cache, exist_ok=True)
        # ORT hashes the input path. A basename survives the installer's atomic rename from .partial.
        # Keep existing absolute-path caches in use on older installations.
        named = os.path.join(cache, "by-filename")
        stable = os.path.isdir(named) or not os.listdir(cache)
        if stable:
            os.makedirs(named, exist_ok=True)
        o["ModelCacheDirectory"] = named if stable else cache
    try:
        providers = [("CoreMLExecutionProvider", o), "CPUExecutionProvider"]
        if stable:
            # Sessions are initialised on the main thread before frame processing starts.
            with chdir(args.models):
                return ort.InferenceSession(name, opts, providers=providers)
        return ort.InferenceSession(path, opts, providers=providers)
    except Exception:  # noqa: BLE001
        return ort.InferenceSession(path, opts, providers=["CPUExecutionProvider"])


def marks(path):
    r = subprocess.run([args.lipmarks, path, "--nohands"], capture_output=True, text=True)
    if r.returncode:
        fail("couldn't look at the face: " + (r.stderr.strip()[-200:] or "lipmarks failed"))
    return json.loads(r.stdout)


def five(m):
    """Eye centres, nose tip and mouth corners (image-left first) from Apple Vision's face outlines."""
    if not m or len(m.get("leye", [])) < 3 or len(m.get("reye", [])) < 3 or len(m.get("outer", [])) < 4:
        return None
    e1, e2 = np.mean(m["leye"], axis=0), np.mean(m["reye"], axis=0)
    if e1[0] > e2[0]:
        e1, e2 = e2, e1
    axis = (e2 - e1) / (np.linalg.norm(e2 - e1) + 1e-6)
    lips = np.array(m["outer"], dtype=np.float64)
    proj = lips @ axis
    m1, m2 = lips[int(np.argmin(proj))], lips[int(np.argmax(proj))]
    crest = np.array(m.get("crest") or m.get("nose"), dtype=np.float64)
    down = np.array([-axis[1], axis[0]])
    nose = crest[int(np.argmax(crest @ down))] if len(crest) else (e1 + e2) / 2 + down * np.linalg.norm(e2 - e1) * 0.6
    return np.array([e1, e2, nose, m1, m2], dtype=np.float32)


def warp(frame, pts, template, size):
    matrix = cv2.estimateAffinePartial2D(pts, template * size, method=cv2.RANSAC, ransacReprojThreshold=100)[0]
    return cv2.warpAffine(frame, matrix, (size, size), borderMode=cv2.BORDER_REPLICATE, flags=cv2.INTER_AREA), matrix


def box_mask(size, blur=0.3):
    m = np.ones((size, size), np.float32)
    edge = max(int(size * 0.5 * blur) // 2, 1)
    m[:edge, :] = 0
    m[-edge:, :] = 0
    m[:, :edge] = 0
    m[:, -edge:] = 0
    return cv2.GaussianBlur(m, (0, 0), size * 0.5 * blur * 0.25)


def paste(frame, crop, mask, matrix):
    """crop (float BGR 0..255) back into frame through the inverse of matrix, blended by mask (0..1)."""
    H, W = frame.shape[:2]
    size = crop.shape[0]
    inverse = cv2.invertAffineTransform(matrix)
    corners = cv2.transform(np.array([[[0, 0], [size, 0], [size, size], [0, size]]], np.float32), inverse)[0]
    x1, y1 = np.clip(np.floor(corners.min(0)).astype(int), 0, [W, H])
    x2, y2 = np.clip(np.ceil(corners.max(0)).astype(int), 0, [W, H])
    if x2 - x1 < 4 or y2 - y1 < 4:
        return frame
    inverse[0, 2] -= x1
    inverse[1, 2] -= y1
    m = cv2.warpAffine(mask, inverse, (x2 - x1, y2 - y1)).clip(0, 1)[:, :, None]
    face = cv2.warpAffine(crop, inverse, (x2 - x1, y2 - y1), borderMode=cv2.BORDER_REPLICATE)
    out = frame.copy()
    region = out[y1:y2, x1:x2].astype(np.float32)
    out[y1:y2, x1:x2] = (region * (1 - m) + face * m).clip(0, 255).astype(np.uint8)
    return out


class OneEuro:
    """One-Euro filter (Casiez et al.): steady when still, no lag when the head moves."""

    def __init__(self, fps, min_cutoff=1.2, beta=0.02, d_cutoff=1.0):
        self.fps, self.min_cutoff, self.beta, self.d_cutoff = fps, min_cutoff, beta, d_cutoff
        self.x = None
        self.dx = None

    def __call__(self, x):
        if self.x is None:
            self.x, self.dx = x.copy(), np.zeros_like(x)
            return x
        dx = (x - self.x) * self.fps
        a_d = 1.0 / (1.0 + self.fps / (2 * math.pi * self.d_cutoff))
        self.dx = a_d * dx + (1 - a_d) * self.dx
        cutoff = self.min_cutoff + self.beta * np.abs(self.dx)
        a = 1.0 / (1.0 + self.fps / (2 * math.pi * cutoff))
        self.x = a * x + (1 - a) * self.x
        return self.x.copy()


t0 = time.time()


say("STATUS", "loading the face models")
enhancers = queue.Queue()
enhancers.put(session("gfpgan_1.4.onnx"))
parser = session("bisenet_resnet_34.onnx")
parser_ahead = session("bisenet_resnet_34.onnx")  # its own copy for the thread that prepares the next frame
say("PROGRESS", "0.04")

say("STATUS", "finding the face in the clip (Apple Vision)")
vm = marks(args.video)
display_w, display_h, M = vm["w"], vm["h"], vm["frames"]
# Vision reports display dimensions, which can differ from the decoded pixels of anamorphic clips.
# Use the same even raster for the FFmpeg pipe and H.264 output, and put Vision's points in that raster.
W, H = max(2, display_w // 2 * 2), max(2, display_h // 2 * 2)
point_scale = np.array([W / display_w, H / display_h], dtype=np.float32)
P = [points * point_scale if points is not None else None for points in (five(m) for m in M)]
if not any(x is not None for x in P):
    fail("no face found in this clip — pick a piece where the face is clearly visible")


def spot(p):
    """Centre and size of a face from its five points."""
    return p.mean(0), max(float(np.ptp(p, 0).max()) * 2.0, 8.0)


def same_face(p, q, frames=1):
    """Whether five points p and q (`frames` apart) can be the same face: it moved less than half its size (a little more
    over a longer gap) and didn't change size abruptly."""
    (c1, s1), (c2, s2) = spot(p), spot(q)
    return float(np.linalg.norm(c1 - c2)) <= (0.5 + 0.06 * (frames - 1)) * max(s1, s2) and 0.6 < s1 / s2 < 1.67


# One face, followed. Apple Vision reports one face per frame, and with two people in the picture it sometimes reports
# the other one for a frame or a few: the retouch would jump onto the other person and fly back across the picture
# (the time filter drags it through the frames in between). A jump that comes back within half a second is not this
# face — those frames count as a moment where the face was lost (carried by optical flow below); a jump that stays is a
# cut to another face: the filter starts over there and nothing is blended across it. A run shorter than a fifth of a
# second (a flash of another face) is dropped too.
cuts = set()
foreign = 0
track = None
i = 0
while i < len(P):
    if P[i] is None:
        i += 1
        continue
    if track is None or same_face(P[i], track):
        track = P[i]
        i += 1
        continue
    back = next((k for k in range(i + 1, min(len(P), i + 13)) if P[k] is not None and same_face(P[k], track, k - i + 1)), None)
    if back is not None:
        for k in range(i, back):
            if P[k] is not None:
                P[k] = None
                foreign += 1
        i = back
    else:
        cuts.add(i)
        track = P[i]
        i += 1
runs = sorted(cuts | {0, len(P)})
for r0, r1 in zip(runs, runs[1:]):
    # A short shot with the same face throughout is a valid input (including the installer self-test).
    if len(runs) > 2 and r1 - r0 < 6:
        for k in range(r0, r1):
            if P[k] is not None:
                P[k] = None
                foreign += 1
        cuts.discard(r0)
if foreign:
    say("STATUS", f"skipped {foreign} frames where Vision saw another face")
if not any(x is not None for x in P):
    fail("couldn't follow one face in this clip — pick a section with a clearly visible face")
for i in range(len(P)):  # short Vision misses (1–2 frames) are filled in
    if P[i] is None:
        a = next((j for j in range(i - 1, max(-1, i - 3), -1) if P[j] is not None), None)
        b = next((j for j in range(i + 1, min(len(P), i + 3)) if P[j] is not None), None)
        if a is not None and b is not None and same_face(P[a], P[b], b - a) and not any(a < c <= b for c in cuts):
            P[i] = P[a] + (P[b] - P[a]) * ((i - a) / (b - a))

FF = args.ffmpeg
probe = subprocess.run([FF, "-hide_banner", "-i", args.video], capture_output=True, text=True).stderr
fps_m = re.search(r"(\d+(?:\.\d+)?) fps", probe)
fps = fps_m.group(1) if fps_m else "30"
has_audio = "Audio:" in probe

# Developer check of the gap tracking: GAZIYAV_FS_DROP="60-89" hides Vision's face in those frames.
if os.environ.get("GAZIYAV_FS_DROP"):
    lo, hi = (int(v) for v in os.environ["GAZIYAV_FS_DROP"].split("-"))
    for i in range(max(0, lo), min(len(P), hi + 1)):
        P[i] = None

# Gaps: where Vision loses the face for a moment (a quick turn, motion blur, a hand), the face is carried by optical
# flow — feature points inside the face are tracked frame to frame (pyramidal Lucas–Kanade, each one checked by tracking
# it back), a similarity transform is fitted to them (RANSAC) and moves the five face points. Forward from the last face
# and backward from the next one, blended across the gap. Where the flow loses it too, the retouch fades out and back in
# over a quarter of a second instead of popping back to the original face.
MAX_GAP = 90  # frames; a longer gap is a cut or the person left the frame
gaps = []
i = 0
while i < len(P):
    if P[i] is not None:
        i += 1
        continue
    j = i
    while j < len(P) and P[j] is None:
        j += 1
    if j - i <= MAX_GAP and (i > 0 or j < len(P)):
        gaps.append((i - 1 if i > 0 else None, j if j < len(P) else None))
    i = j
tracked = 0
if gaps:
    need = set()
    for a, b in gaps:
        need.update(range(0 if a is None else a, (len(P) - 1 if b is None else b) + 1))
    gw = min(640, W)
    scale = gw / W
    gh = max(2, int(round(H * scale / 2)) * 2)
    gray = {}
    proc = subprocess.Popen([FF, "-v", "error", "-i", args.video, "-vf", f"scale={gw}:{gh},format=gray", "-f", "rawvideo", "-"], stdout=subprocess.PIPE)
    k = 0
    while True:
        buf = proc.stdout.read(gw * gh)
        if len(buf) < gw * gh:
            break
        if k in need:
            gray[k] = np.frombuffer(buf, np.uint8).reshape(gh, gw)
        k += 1
    proc.wait()

    def features(g, pts):
        """Corners inside the face (a disc around the five points), the things optical flow can follow."""
        c = pts.mean(0)
        r = max(12.0, float(np.linalg.norm(pts[1] - pts[0])) * 1.3)
        mask = np.zeros(g.shape, np.uint8)
        cv2.circle(mask, (int(c[0]), int(c[1])), int(r), 255, -1)
        f = cv2.goodFeaturesToTrack(g, maxCorners=150, qualityLevel=0.01, minDistance=4, mask=mask)
        return None if f is None else f.astype(np.float32)

    def carry(start, stop, step):
        """The five points of frame `start`, moved frame by frame towards `stop` (exclusive) while the flow holds."""
        out = {}
        if start not in gray:
            return out
        pts = (P[start] * scale).astype(np.float32)
        g0 = gray[start]
        feats = features(g0, pts)
        k = start
        while feats is not None and len(feats) >= 8:
            k2 = k + step
            if k2 == stop or k2 not in gray:
                break
            g1 = gray[k2]
            nxt, st, _ = cv2.calcOpticalFlowPyrLK(g0, g1, feats, None, winSize=(21, 21), maxLevel=3)
            back, st2, _ = cv2.calcOpticalFlowPyrLK(g1, g0, nxt, None, winSize=(21, 21), maxLevel=3)
            ok = (st.ravel() == 1) & (st2.ravel() == 1) & (np.linalg.norm((back - feats).reshape(-1, 2), axis=1) < 1.0)
            if ok.sum() < 8:
                break
            m, inl = cv2.estimateAffinePartial2D(feats[ok], nxt[ok], method=cv2.RANSAC, ransacReprojThreshold=2.0)
            if m is None or inl is None or inl.sum() < 8:
                break
            pts = cv2.transform(pts[None], m)[0]
            out[k2] = pts / scale
            feats = nxt[ok][inl.ravel() == 1].reshape(-1, 1, 2)
            if len(feats) < 40:
                feats = features(g1, pts)
            g0, k = g1, k2
        return out

    for a, b in gaps:
        fwd = carry(a, b if b is not None else len(P), 1) if a is not None else {}
        bwd = carry(b, a if a is not None else -1, -1) if b is not None else {}
        lo = (a + 1) if a is not None else 0
        hi = (b - 1) if b is not None else len(P) - 1
        apart = a is not None and b is not None and not same_face(P[a], P[b], b - a)  # a cut inside the gap
        for k in range(lo, hi + 1):
            if k in fwd and k in bwd and not apart:
                w = (k - a) / (b - a)
                P[k] = (fwd[k] * (1 - w) + bwd[k] * w).astype(np.float32)
            elif k in fwd or k in bwd:
                P[k] = (fwd.get(k) if k in fwd else bwd[k]).astype(np.float32)
            if P[k] is not None:
                tracked += 1
    del gray
if tracked:
    say("STATUS", f"kept the face through {tracked} frames where it turned or blurred")

# How much of the retouch each frame shows: all of it, except the quarter second before and after a gap the flow couldn't
# bridge, where it fades (the original face comes back softly, never with a jump).
FADE = 6
alpha = [0.0 if p is None else 1.0 for p in P]
d = 1e9
for i in range(len(P)):
    d = 0 if P[i] is None else d + 1
    alpha[i] = min(alpha[i], d / (FADE + 1))
d = 1e9
for i in range(len(P) - 1, -1, -1):
    d = 0 if P[i] is None else d + 1
    alpha[i] = min(alpha[i], d / (FADE + 1))
# Points filtered over time, each run of frames with a face on its own.
S = [None] * len(P)
flt = None
for i, pts in enumerate(P):
    if pts is None:
        flt = None
        continue
    if flt is None or i in cuts:
        flt = OneEuro(float(fps))
    S[i] = flt(pts.astype(np.float64)).astype(np.float32)
say("PROGRESS", "0.08")

BOX512 = box_mask(512)
DILATE = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (11, 11))
MEAN, STD = np.array([0.485, 0.456, 0.406], np.float32), np.array([0.229, 0.224, 0.225], np.float32)


def parse(crop_bgr, net=None):
    """Face-parser classes of a crop, at the crop's size."""
    x = cv2.resize(crop_bgr, (512, 512))[:, :, ::-1].astype(np.float32) / 255.0
    x = ((x - MEAN) / STD).transpose(2, 0, 1)[None].astype(np.float32)
    seg = (net or parser).run(None, {"input": x})[0][0].argmax(0).astype(np.uint8)
    return cv2.resize(seg, crop_bgr.shape[:2][::-1], interpolation=cv2.INTER_NEAREST)


def soft(m):
    return (cv2.GaussianBlur(m.astype(np.float32).clip(0, 1), (0, 0), 5).clip(0.5, 1) - 0.5) * 2


# The last frame's face mask, in the aligned square (the face sits in the same place in every frame there).
prev_region = None


def look_prepare(frame, pts):
    """The aligned 512 square of the person and its face labels (one frame ahead, on the preparing thread)."""
    crop, matrix = warp(frame, pts, FFHQ_512, 512)
    return frame, crop, matrix, parse(crop, parser_ahead)



def enhance(crop):
    """GFPGAN on the aligned 512 crop (on whichever restorer is free)."""
    x = ((crop[:, :, ::-1] / 255.0 - 0.5) / 0.5).transpose(2, 0, 1)[None].astype(np.float32)
    s = enhancers.get()
    try:
        e = s.run(None, {"input": x})[0][0]
    finally:
        enhancers.put(s)
    return (np.clip((e.transpose(1, 2, 0) + 1) / 2, 0, 1)[:, :, ::-1] * 255).astype(np.float32)


retouch_prev = None
RETOUCH = max(0.0, min(1.0, args.strength))


def retouch(a, frame, crop, matrix, seg):
    """The person's own face through GFPGAN, mixed in at --strength inside the face outline (no hair or background from
    the restorer). Its fine detail is averaged with the last frame's (aligned crop) so the skin doesn't shimmer."""
    global prev_region, retouch_prev
    e = enhance(crop)
    base = cv2.GaussianBlur(e, (0, 0), 2.5)
    detail = e - base
    if retouch_prev is not None:
        detail = 0.45 * detail + 0.55 * retouch_prev
    retouch_prev = detail
    region = cv2.GaussianBlur(cv2.dilate(soft(np.isin(seg, FACE_CLASSES)), DILATE), (0, 0), 3)
    if prev_region is not None:
        region = 0.65 * region + 0.35 * prev_region
    prev_region = region
    return paste(frame, base + detail, np.minimum(BOX512, region) * (a * RETOUCH), matrix)


decode_filter = f"scale={W}:{H}:in_color_matrix=bt709:in_range=tv,setsar=1,format=bgr24"
reader = subprocess.Popen([FF, "-v", "error", "-hwaccel", "videotoolbox", "-i", args.video, "-vf", decode_filter, "-f", "rawvideo", "-"],
                          stdout=subprocess.PIPE)
cmd = [FF, "-y", "-v", "error", "-f", "rawvideo", "-pix_fmt", "bgr24", "-s", f"{W}x{H}", "-r", fps, "-i", "-", "-i", args.video]
conv = "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p"
cmd += ["-filter_complex", f"[0:v]{conv}[v]", "-map", "[v]"]
if has_audio:
    cmd += ["-map", "1:a:0", "-c:a", "aac", "-b:a", "192k"]
rate = max(8, min(40, round(W * H * float(fps) / 1e6 * 0.25)))
cmd += ["-c:v", "h264_videotoolbox", "-b:v", f"{rate}M", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
        "-movflags", "+faststart", "-shortest", args.out]
writer = subprocess.Popen(cmd, stdin=subprocess.PIPE)

say("STATUS", "styling the face")
size = W * H * 3
n = len(M)
i = 0
written = 0
t1 = time.time()
pending = collections.deque()  # finished frames, in order


def write_ready():
    """Writes the finished frames in order."""
    global written
    while pending:
        writer.stdin.write(np.ascontiguousarray(pending.popleft()).tobytes())
        written += 1
        if written % 10 == 0:
            say("PROGRESS", f"{0.1 + 0.88 * min(1, written / max(1, n)):.3f}")
            if written == 20:
                per = (time.time() - t1) / 20
                say("STATUS", f"retouching the face · about {max(1, round(per * (n - written)))} s left")


prep = ThreadPoolExecutor(max_workers=1)
ahead = collections.deque()  # (frame, strength, starts over, future of the prepared frame or None)
eof = False


def feed():
    """Reads the next frame and starts its preparation."""
    global i, eof
    buf = reader.stdout.read(size)
    if len(buf) < size:
        eof = True
        return
    frame = np.frombuffer(buf, np.uint8).reshape(H, W, 3)
    pts = S[i] if i < len(S) else None
    a = alpha[i] if i < len(alpha) else 0.0
    if pts is None or a <= 0:
        ahead.append((frame, 0.0, True, None))
    else:
        ahead.append((frame, a, i in cuts, prep.submit(look_prepare, frame, pts)))
    i += 1


while True:
    while not eof and len(ahead) < 3:
        feed()
    if not ahead:
        break
    frame, a, fresh, fut = ahead.popleft()
    if fresh:
        prev_region = retouch_prev = None  # a new run of the face (or another face) starts clean
    if fut is None:
        pending.append(frame)
    else:
        try:
            pending.append(retouch(a, *fut.result()))
        except Exception as e:  # noqa: BLE001
            fail(f"the face look stopped: {type(e).__name__}: {str(e)[:160]}")
    write_ready()
prep.shutdown()
decode_status = reader.wait()
writer.stdin.close()
encode_status = writer.wait()
if decode_status != 0 or not written:
    fail("couldn't read the video frames")
if encode_status != 0 or not os.path.exists(args.out):
    fail("couldn't write the result")
say("STATUS", f"done in {time.time() - t0:.0f} s ({written} frames)")
say("PROGRESS", "1")
