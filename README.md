# Catnap Theatre Community

**Community 0.10.24** is the current working development build for desktop Chrome and Brave. Open a Suno playlist and give it a stage with cover art, lyrics and visuals.

**[Install guide](https://catnapradio.com/theatre/install/community/) · [Download ZIP](https://github.com/inaratalamasca/catnap-theatre/releases/download/v0.10.24-community-preview/Catnap-Theatre-Community-v0.10.24.zip) · [GitHub release](https://github.com/inaratalamasca/catnap-theatre/releases/tag/v0.10.24-community-preview)**

## Install

1. Download and extract the ZIP.
2. Open `chrome://extensions` in Chrome or `brave://extensions` in Brave. Turn on **Developer mode** and choose **Load unpacked**.
3. Select the extracted folder containing `manifest.json`.
4. Open a Suno playlist and click **Theatre** or the pinned Catnap icon. Use the gear to open **Presentation controls**.

The Chrome Web Store button is **Pending approval**. Install or switch extensions between shows.

## What you get

- Artwork, lyrics and playlist layouts with compact song credits.
- Separate colours for the playlist, artwork and lyrics panels, plus logo size and stream-name size and colour.
- Media Board for local pictures, GIFs and muted loops. Find pads by keyword, orientation and media type, and assign keyboard or Stream Deck shortcuts to any stage.
- Spectrum bars, Wave, Pulse rings and Stars with opacity, tint and reaction strength.
- An optional same-tab YouTube player when the current song includes a video link in its public Suno description.

Community uses Suno's existing player and keeps its preferences and visuals in the browser. For AIU Inbox, broadcast and Discord controls, use the [Host install guide](https://catnapradio.com/theatre/install/host/).

## Stream Check for Windows

Use [Stream Check](https://catnapradio.com/theatre/stream-check/) when Discord audio cuts out or changes speed. Check in your browser or use the Windows app for PC readings. Mark glitches as you stream and save a report you can share. [Source and build instructions](tools/stream-check/README.md).

## Source and project links

- [Community 0.10.24 source and data use](releases/community-0.10.24/README.md)
- [Catnap project overview](https://github.com/inaratalamasca/catnap-studio)
- [AIU inbox walkthrough](https://github.com/inaratalamasca/aiu-inbox-playlist-guide)
- [Earlier release history](https://github.com/inaratalamasca/catnap-theatre/releases)

The `extension/` tree and repository test suite retain the earlier standalone implementation. Run `npm ci --ignore-scripts` and `npm run check` for those checks.

## Use and sharing

First-party code and documentation use [PolyForm Noncommercial 1.0.0](LICENSE). Commercial use outside its permitted purposes needs separate written permission from Ina. [Branding and third-party rights](LICENSING.md) are separate.
