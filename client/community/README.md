# CallChat Community Web Client

CallChat Community is the public client layer used to produce the branded
CallChat web experience while retaining Matrix protocol compatibility.

The distribution is assembled from Element Web `v1.12.23` plus the files in
this directory. Element Web is licensed under AGPL-3.0 (or a separate commercial
licence from Element). CallChat Community modifications are published so hosted
users can obtain the corresponding source required by the AGPL network-use
clause.

## Editions

- **Community** uses this complete public client and can connect to any approved
  Matrix homeserver configured by its operator.
- **Shield Showcase** uses the same public client at `callchat.org/app/` with
  CallChat's server-side entitlement, policy, support, managed recovery and
  customer operations. Those separate services are not hidden modifications to
  the AGPL client.
- **Element compatibility** remains available at `callchat.org/element/` and in
  the official mobile/desktop apps.

## Public files

- `config.community.json` - safe self-host template.
- `client-profile.community.json` - edition and navigation profile.
- `callchat-shell.js` / `callchat-shell.css` - branded command surface.
- `home.html` - embedded CallChat workspace.
- `callchat-client.test.mjs` - distribution contract.

## Before a call

Open **Devices** in the CallChat bar and choose **Test microphone** or
**Test camera**. The browser requests access only to the device you choose.
Speak to check the level meter, or look at the muted camera preview. The
check does not record media, play your voice through speakers, or send it
to another participant. It requires HTTPS (or localhost) and a browser
with native dialog and media capture support.

**Stop check**, **Done**, switching devices, hiding the tab or leaving the
page releases the test stream. Each check has a 30-second limit. A browser
permission prompt may remain after cancellation. If access arrives late,
the shell releases it immediately. This check is independent of active
calls and does not test room membership, TURN or another person's device.

## Deployment and offline tests

Ship both shell files together. Serve a copy of `client-profile.community.json`
as `client-profile.json` next to the web client entry page. Relative navigation
links use the page's base URL. If the profile fails or takes more than 2.5
seconds, the bar uses the public Community defaults.

From the repository root run `node client/community/callchat-client.test.mjs`.
For the optional offline lifecycle suite, make `jsdom` 26 available in the
Node test environment and run `node --test scripts/test-callchat-shell.mjs`.
This suite uses simulated streams and timers in isolated windows. The
deployed client requires no new libraries.

Do not commit production credentials, customer records, entitlement secrets,
server access details or private ZMath research here.
