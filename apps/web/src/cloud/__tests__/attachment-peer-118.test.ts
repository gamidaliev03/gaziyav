import { describe, expect, test } from "bun:test";
import {
 assignRoleForMedia, canAddMoreAttachments, mediaTypeOfSource,
 reassignAttachmentRole, reconcileAttachmentsForModel, remainingSlotsForSpecs,
 validateAttachments, type AttachedItem, type AttachmentRoleSpec,
} from "../components/attachment-roles";
import { schemaAttachmentRoles, validateSchemaAttachments } from "../components/schema-form";
import { wsCatalog } from "@/wavespeed/gen-catalog";
import { modalGenModelsFor } from "@/modal/gen-catalog";

const assets = ["a", "b", "c"].map(id => ({ id, type: "image" as const }));
const live = (source: AttachedItem["source"]) => mediaTypeOfSource(source, assets);
const missingA = (source: AttachedItem["source"]) => mediaTypeOfSource(source, assets.slice(1));
const image = (uid: string, roleId: string, id = uid): AttachedItem =>
 ({ uid, roleId, source: { from: "media", id }, status: "ready" });
const flux = wsCatalog("wavespeed").find(m => m.id === "wavespeed-ai/flux-dev")!;
const fluxRoles = schemaAttachmentRoles(flux);
function pendingDraft(): AttachedItem[] {
 const first = image("a", "image");
 const assigned = assignRoleForMedia("image", fluxRoles, [first], undefined, live);
 return [first, { ...image("b", assigned.roleId!), needsRole: assigned.needsRole }];
}

describe("Dept10 independent attachment review", () => {
 test("unresolved optional role survives draft JSON and cannot enter payload through reconciliation or a swap", () => {
  const draft = JSON.parse(JSON.stringify(pendingDraft())) as AttachedItem[];
  expect(draft[1].needsRole).toBe(true);
  for (let i = 0; i < 4; i++) {
   const reconciled = reconcileAttachmentsForModel(draft, fluxRoles, live);
   const result = validateSchemaAttachments(reconciled, flux, fluxRoles, live);
   expect(result.validation.sendableByRole.mask_image).toHaveLength(0);
   expect(result.validation.canSend).toBe(false);
   expect(result.reconciled.map(i => i.uid)).toEqual(["a", "b"]);
  }
  expect(remainingSlotsForSpecs(draft, fluxRoles, live)).toBe(0);
  expect(canAddMoreAttachments(draft, fluxRoles, live)).toBe(false);
  expect(assignRoleForMedia("image", fluxRoles, draft, undefined, live).roleId).toBeNull();
  const swapped = reassignAttachmentRole(draft, "b", "image", fluxRoles, live);
  expect(swapped.find(i => i.uid === "a")?.needsRole).toBe(true);
  expect(swapped.find(i => i.uid === "b")?.needsRole).toBeUndefined();
  const blocked = validateSchemaAttachments(swapped, flux, fluxRoles, live).validation;
  expect(blocked.sendableByRole.mask_image).toHaveLength(0);
  expect(blocked.sendableByRole.image.map(i => i.uid)).toEqual(["b"]);
  const explicit = reassignAttachmentRole(swapped, "a", "mask_image", fluxRoles, live);
  expect(validateSchemaAttachments(explicit, flux, fluxRoles, live).validation.canSend).toBe(true);
 });

 test("missing stale-ready media does not consume capacity or displace a live source; restoration stays bounded", () => {
  const roles: AttachmentRoleSpec[] = [
   { id: "first", label: "First", accept: ["image"], required: true, max: 1 },
   { id: "last", label: "Last", accept: ["image"], max: 1 },
  ];
  const original = [image("a", "first"), image("b", "last")];
  expect(remainingSlotsForSpecs(original, roles, missingA)).toBe(1);
  expect(assignRoleForMedia("image", roles, original, undefined, missingA).roleId).toBe("first");
  const moved = reassignAttachmentRole(original, "b", "first", roles, missingA);
  expect(moved[0]).toEqual(original[0]);
  expect(moved.map(i => i.uid)).toEqual(["a", "b"]);
  const recovered = [...original, image("c", "first")];
  const missing = validateAttachments(recovered, roles, missingA);
  expect(missing.canSend).toBe(false);
  expect(missing.sendableByRole.first.map(i => i.uid)).toEqual(["c"]);
  for (const resolve of [live, missingA, live, missingA]) {
   const settled = reconcileAttachmentsForModel(recovered, roles, resolve);
   const check = validateAttachments(settled, roles, resolve);
   expect(settled.map(i => i.uid)).toEqual(["a", "b", "c"]);
   expect(check.sendableByRole.first.length).toBeLessThanOrEqual(1);
   expect(check.sendableByRole.last.length).toBeLessThanOrEqual(1);
  }
 });

 test("explicit optional-to-optional swap never approves the displaced item's new meaning", () => {
  const roles: AttachmentRoleSpec[] = [
   { id: "image", label: "Image", accept: ["image"], required: true, max: 1 },
   { id: "mask", label: "Mask", accept: ["image"], max: 1, requiresExplicitRole: true },
   { id: "background", label: "Background", accept: ["image"], max: 1, requiresExplicitRole: true },
  ];
  const original = [image("a", "image"), image("b", "mask"), image("c", "background")];
  const moved = reassignAttachmentRole(original, "b", "background", roles, live);
  expect(moved.find(i => i.uid === "c")).toMatchObject({ roleId: "mask", needsRole: true });
  expect(moved.find(i => i.uid === "b")).toMatchObject({ roleId: "background" });
  const check = validateAttachments(moved, roles, live);
  expect(check.sendableByRole.mask).toHaveLength(0);
  expect(check.sendableByRole.background.map(i => i.uid)).toEqual(["b"]);
  expect(check.canSend).toBe(false);
 });

 test("model switch to text-only preserves inactive pending media without blocking a text-only request", () => {
  const textOnly = modalGenModelsFor("image").find(m => m.id === "modal/qwen-image-2.1")!;
  const roles = schemaAttachmentRoles(textOnly);
  expect(roles).toEqual([]);
  const switched = validateSchemaAttachments(pendingDraft(), textOnly, roles, live);
  console.log("PEER118 inactive pending-role switch", JSON.stringify({
   model: textOnly.id, roles, reconciled: switched.reconciled, validation: switched.validation,
  }));
  expect(switched.reconciled.map(i => i.uid)).toEqual(["a", "b"]);
  expect(switched.reconciled[1].needsRole).toBe(true);
  expect(switched.validation.sendableByRole).toEqual({});
  expect(switched.validation.canSend).toBe(true);
 });
});

test("inactive pending image cannot block audio/video-only roles and retains consent when the original model returns", () => {
 const pending = pendingDraft();
 for (const type of ["audio", "video"] as const) {
  for (const id of ["mask_image", "other_media"]) {
   const roles: AttachmentRoleSpec[] = [{ id, label: type, accept: [type], max: 1 }];
   const switched = reconcileAttachmentsForModel(pending, roles, live);
   const result = validateAttachments(switched, roles, live);
   const returned = validateSchemaAttachments(switched, flux, fluxRoles, live);
   expect(returned.reconciled.map(i => i.uid)).toEqual(["a", "b"]);
   expect(returned.reconciled[1].needsRole).toBe(true);
   expect(returned.validation.sendableByRole.mask_image).toHaveLength(0);
   expect(returned.validation.canSend).toBe(false);
   console.log("PEER118 incompatible pending-role switch", JSON.stringify({
    id, type, switched, validation: result, returned: returned.validation,
   }));
   expect(result.sendableByRole[id]).toHaveLength(0);
   expect(result.canSend).toBe(true);
  }
 }
});

test("pending optional overflow is inactive after a cap shrink and becomes a choice again when capacity returns", () => {
 const original = [image("a", "image"), image("b", "mask_image"),
  { ...image("c", "mask_image"), needsRole: true }];
 for (const max of [1, 2]) {
  const roles = fluxRoles.map(r => r.id === "mask_image" ? { ...r, max } : r);
  const generic = reconcileAttachmentsForModel(original, roles, live);
  const paths = [
   { reconciled: generic, validation: validateAttachments(generic, roles, live) },
   validateSchemaAttachments(original, flux, roles, live),
  ];
  for (const result of paths) {
   expect(result.reconciled.map(i => i.uid)).toEqual(["a", "b", "c"]);
   expect(result.reconciled[2].needsRole).toBe(true);
   expect(result.validation.sendableByRole.mask_image.length).toBeLessThanOrEqual(max);
   expect(result.validation.sendableByRole.mask_image.some(i => i.uid === "c")).toBe(false);
   expect(result.validation.canSend).toBe(max < 2);
   expect(remainingSlotsForSpecs(result.reconciled, roles, live)).toBe(0);
   const expandedRoles = fluxRoles.map(r => r.id === "mask_image" ? { ...r, max: 2 } : r);
   const returned = validateSchemaAttachments(result.reconciled, flux, expandedRoles, live);
   expect(returned.reconciled[2].needsRole).toBe(true);
   expect(returned.validation.sendableByRole.mask_image.map(i => i.uid)).toEqual(["b"]);
   expect(returned.validation.canSend).toBe(false);
  }
 }
});


test("zero-capacity pending role is preserved without blocking and needs confirmation after reactivation", () => {
 const original = pendingDraft();
 const zeroRoles = fluxRoles.map(r => r.id === "mask_image" ? { ...r, max: 0 } : r);
 const changed = reconcileAttachmentsForModel(original, zeroRoles, live);
 const inactive = validateAttachments(changed, zeroRoles, live);
 expect(changed.map(i => i.uid)).toEqual(["a", "b"]);
 expect(changed[1].needsRole).toBe(true);
 expect(inactive.sendableByRole.mask_image).toHaveLength(0);
 expect(inactive.canSend).toBe(true);
 const restored = validateSchemaAttachments(changed, flux, fluxRoles, live);
 expect(restored.validation.canSend).toBe(false);
 expect(restored.validation.sendableByRole.mask_image).toHaveLength(0);
 expect(restored.reconciled[1].needsRole).toBe(true);
});
