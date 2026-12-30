# Catnap Theatre Community

**Community 0.11.5** · Public preview for desktop Chrome and Brave

**[Download 0.11.5 ZIP](https://github.com/inaratalamasca/catnap-theatre/releases/download/v0.11.5-community-preview/Catnap-Theatre-Community-v0.11.5.zip)** · [SHA-256](https://github.com/inaratalamasca/catnap-theatre/releases/download/v0.11.5-community-preview/Catnap-Theatre-Community-v0.11.5.zip.sha256) · [Release notes](https://github.com/inaratalamasca/catnap-theatre/releases/tag/v0.11.5-community-preview) · [Source and setup](releases/community-0.11.5/)

Run a listening party from an empty queue, a Suno playlist or a [Catnap show](https://catnapradio.com/shows/). Mix Suno, YouTube, Rumble and other supported links in one running order. No AIU Inbox or desktop helper is required.

## Run your first show

1. Extract the release ZIP into a folder you can keep. Between shows, enable **Developer mode** at `chrome://extensions` or `brave://extensions`, choose **Load unpacked** and select the folder containing `manifest.json`.
2. Pin Catnap and open **Show controls**. Choose **Queue only** or **Existing Suno playlist** and enter a host name. **Start new show** publishes a public Catnap page with your host name and running order. Use **Open show playlist** to share it.
3. Use **Add songs** to paste links. Requestor names are optional. Fairplay starts on. Move, hold, release or remove tracks, then **Load** to cue quietly and **Play** when ready. Confirm **End show** to finalize the page.
4. For a private replay, choose **Open a Catnap playlist** instead. Preview the order and select **Open in Theatre**. Playback waits for you. Repeats and holds carry over and edits stay local.

## Stage and controls

- **Open control tabs** puts Show queue and Presentation in one tab and Media Board in another. Share the Theatre window alone. Split view is available at 1,060 px and wider.
- **Presentation → Background visualizer → Match song cover** samples the artwork for colours. Choose a fixed palette or adjust the spectrum bar count. Change playback bar opacity under **Layout & lyrics**.
- Place pictures, GIFs and muted loops on six stage positions or use a Full stage overlay. Display lyrics, switch show screens and customize the artwork, panels and stream name.

## Connections and privacy

**Import only** keeps Suno read-only. Optional creation and append use the signed-in Suno website in this browser and can open or interact with a Suno tab. The browser-only MCP check is experimental. It is separate from website sync. Other providers may require a sign-in or a Play click.

Discord announcements are optional. The extension declares Chromium’s debugger permission for keyboard submission to the selected Discord text tab. Discord site access is requested during setup. Review the [included guide and data flows](releases/community-0.11.5/README.md) and [permissions](releases/community-0.11.5/manifest.json). AIU Inbox and Radio broadcasting are [Host features](https://github.com/inaratalamasca/catnap-studio#advanced-hosting).

## Stream Check for Windows

Use [Stream Check](https://catnapradio.com/theatre/stream-check/) when Discord audio cuts out or changes speed. Check in your browser or use the Windows app for PC readings. Mark glitches as you stream and save a report you can share. [Source and build instructions](tools/stream-check/README.md).

## Source and project links

- [Community 0.11.5 source and data use](releases/community-0.11.5/README.md)
- [Catnap project overview](https://github.com/inaratalamasca/catnap-studio)
- [AIU inbox walkthrough](https://github.com/inaratalamasca/aiu-inbox-playlist-guide)
- [Earlier release history](https://github.com/inaratalamasca/catnap-theatre/releases)

The `extension/` tree and repository test suite retain the earlier standalone implementation. Run `npm ci --ignore-scripts` and `npm run check` for the legacy checks and the 0.11.5 replay and colour tests.

## Use and sharing

First-party code and documentation use [PolyForm Noncommercial 1.0.0](LICENSE). Commercial use outside its permitted purposes needs separate written permission from Ina. [Branding and third-party rights](LICENSING.md) are separate.
