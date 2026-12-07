from pathlib import Path

import pytest

from studio import video_extend


def test_extend_prepares_real_last_frame_for_h3_i2v(tmp_path, monkeypatch):
    commands = []
    monkeypatch.setattr(
        video_extend,
        "probe_file",
        lambda path: {"width": 1920, "height": 1080, "duration": 4.0, "fps": "25/1"},
    )

    def execute(command, **kwargs):
        commands.append(command)
        Path(command[-1]).write_bytes(b"png")

    monkeypatch.setattr(video_extend, "_execute", execute)
    result = video_extend.prepare_h3_input(
        video=tmp_path / "source.mp4",
        comfy_input=tmp_path / "input",
        job_id="job1",
        resolution="480p",
    )
    assert result["first_frame"] == "job_job1_extend_last.png"
    assert (tmp_path / "input" / result["first_frame"]).exists()
    assert (result["width"], result["height"]) == (864, 480)
    assert result["aspect"] == "16:9"
    assert commands[0][commands[0].index("-sseof") + 1] == "-0.1"
    assert commands[0][commands[0].index("-frames:v") + 1] == "1"


def test_extend_stitch_drops_duplicate_frame_and_concatenates_audio_video(tmp_path, monkeypatch):
    source = tmp_path / "source.mp4"
    generated = tmp_path / "generated.mp4"
    output = tmp_path / "extended.mp4"
    source.write_bytes(b"source")
    generated.write_bytes(b"generated")
    commands = []

    def probe(path):
        if path == source:
            return {"width": 1920, "height": 1080, "duration": 4.0, "fps": "25/1", "channels": 2}
        return {"width": 864, "height": 480, "duration": 2.0, "fps": "24/1", "channels": 2}

    def execute(command, **kwargs):
        commands.append(command)
        output.write_bytes(b"0" * 2048)

    monkeypatch.setattr(video_extend, "probe_file", probe)
    monkeypatch.setattr(video_extend, "_execute", execute)
    result = video_extend.stitch(source=source, generated=generated, out_path=output)
    command = commands[0]
    filters = command[command.index("-filter_complex") + 1]
    assert "trim=start_frame=1" in filters
    assert "atrim=start=0.041667" in filters
    assert "concat=n=2:v=1:a=0" in filters
    assert "concat=n=2:v=0:a=1" in filters
    assert result["duplicate_frame_seconds"] == pytest.approx(1 / 24)
    assert result["seconds"] == pytest.approx(6 - 1 / 24)
    assert output.exists()
