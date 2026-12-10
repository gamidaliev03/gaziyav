# Stage releases and installed version

User clarification, 2026-12-10: after every accepted stage, install the current tested build in their Applications and increment the actual application version. Do not keep calling each new build 1.0.107.

## Immediate sequence

1. DATA reliability Batch 01, including R1..R5 and any substantiated residual defect in this exact batch: release target 1.0.108.
2. Adaptive windows (isolated Lipsync/Voice, Source and Color branches): release target 1.0.109 after independent integration/native checks.
3. Increment again for each later accepted stage. Check remote tags before choosing each number.

These are targets until build and install verification actually succeed. A failed candidate does not become an accepted stage merely because tests or a commit finished.

## Release contract

- Root coordinates the version bump once all writers for that stage have handed off the exact accepted commits.
- Update the desktop product version at its source of truth; verify the built Info.plist, packaged app/package.json and About/runtime version agree.
- Do not mass-replace historical audit versions or change unrelated package versions just to make every file contain the release number.
- Build the exact source revision in an isolated build directory. Run the complete web/montage and desktop packaging path and verify the resulting app, not a stale installed binary.
- Before replacing /Applications/Gaziyav.app, back up the current working bundle, check for a real running user instance, and preserve/flush its work through the normal app workflow. Never force-kill an unsaved real project.
- Install the accepted artifact, verify signature/version, and run an isolated smoke using the installed path. Keep a clear rollback path and avoid touching user data/settings.
- Commit version/release notes and update the authorized GitHub development branch/tag or release for that stage with accurate limits. No force-push and no web deployment.
- Record exact source commit, artifact identity, application version, tests, backup path, install time and GitHub refs. Do not report a push/install unless its result was checked.

The original audit remains a historical report of 1.0.107. The current installed version is recorded separately in STATUS.md and the release ledger.
