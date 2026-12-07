"""Local-only first connection helper, invoked with the desktop's bundled Python."""
import json
import os
import secrets
import sys

import modal


APP = os.environ.get("STUDIO_APP_NAME", "gaziyav-modal")
EDITOR_SECRET = "gaziyav-editor"


def discover():
    try:
        url = modal.Function.from_name(APP, "web").get_web_url()
    except modal.exception.NotFoundError:
        return {"state": "new"}
    if not url:
        raise RuntimeError("Modal did not return the Gaziyav web endpoint.")
    pairing = modal.Function.from_name(APP, "pair_editor")
    try:
        pairing.hydrate()
    except modal.exception.NotFoundError:
        return {"state": "legacy", "baseUrl": url}
    # Errors invoking an existing function must not trigger secret creation or redeployment.
    return {"state": "ready", "baseUrl": url, **pairing.remote()}


def main():
    if sys.argv[1:] == ["discover"]:
        result = discover()
    elif sys.argv[1:] == ["create-secret"]:
        modal.Secret.objects.create(EDITOR_SECRET, {"STUDIO_KEY": secrets.token_hex(32)}, allow_existing=True)
        result = {"secretName": EDITOR_SECRET}
    else:
        raise SystemExit("Unknown provisioning action")
    print(json.dumps(result))


if __name__ == "__main__":
    main()
