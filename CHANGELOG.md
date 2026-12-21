# Changelog

## Unreleased

- Build, lint and release through `@n8n/node-cli`; publish from GitHub Actions with npm provenance.
- Requests authenticate through the LiveKit API credential (`httpRequestWithAuthentication`). The credential signs a 60 s token with the grants of each request.
- Trigger: Room Name Prefix and Participant Kind move into an Options collection.
- Themed light and dark icons in `icons/`.
- API Key is a password field.
- SIP trunk digest auth moves into the LiveKit API credential (SIP Trunk Username and SIP Trunk Password). The separate `liveKitSipTrunkAuthApi` credential is removed; recreate any such login on the LiveKit API credential.

## 0.1.0

- LiveKit node: rooms, participants, SIP (transfer, outbound call, trunks, dispatch rules), agent dispatch, access tokens. Usable as an AI tool.
- LiveKit Trigger: signed webhook events, filtered by event, room prefix and participant kind.
