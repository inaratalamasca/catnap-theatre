# Catnap Theatre Community 0.11.5

**Community queue preview · December 29, 2026 · Desktop Brave and Chrome**

## Artwork colours

Go to **Presentation → Background visualizer → Colour palette**. Select **Match song cover** for the current song’s colours. The strip under the menu shows the active source and colours. When neither image nor poster can be sampled, Theatre uses Catnap purple and teal.

Colour matching is optional. Existing settings still apply. Theatre samples locally and may request a public cover anonymously when the browser requires it. No art is uploaded for colour matching. Some sites allow a cover to display but block reading its colours.

## Control tabs

Choose **Open control tabs ↗** in the show or Presentation popup. Both tabs share a regular browser window separate from Theatre. When starting before a player is linked, connect Theatre in the first tab to open the Media Board automatically.

1. Use **Show queue** and **Presentation** in the first tab. Select **Jump to setting…** for a specific section. At 1,060 px or wider, **Split** shows both panels.
2. Open **Media Board ↗** to select pads and stages. **Controls ↗** returns to the first tab. Use **Show Theatre ↗** to bring the player forward.
3. Share only the Theatre window in Discord. Sharing the entire desktop also shows the controls.

The original popups still work. Save pending edits before switching from a popup. Closing a control tab leaves Theatre running. Use the other tab or the original popup to reopen it.

## Replay a Catnap playlist

1. Open a [Catnap show](https://catnapradio.com/shows/) and click the Theatre toolbar icon for a preview. Or open **Show controls → Open a Catnap playlist**. Choose a show or paste its public Catnap Radio show link and select **Preview**. If a show is already running, finish it first.
2. Check the title, host, date and track counts. Select **Open in Theatre**. The show’s stream name appears in Presentation for this replay. Show screens start with the archived title, credits, date and available artwork. Your saved profile name and host draft stay intact.
3. Select **Load** to cue a song or **Play** to start. The queue follows the archived order, including repeats. Played songs are ready again. Held songs wait for **Release**. Listening Parties advance manually. After Parties can use **Autoplay next**.
4. Use the usual controls to edit your local queue. **Original Catnap playlist** opens the source page. **End replay** stops the session. Queue edits stay local and no new show page is published.

When the archive links a Suno playlist and includes Suno songs, Theatre opens that exact playlist or reuses an idle matching tab. It checks for matching song rows without importing any extra tracks. If a row or playlist is unavailable, Theatre can use Suno’s embedded player. Provider controls may require another click or sign-in. A replay does not require connecting Suno for playlist writes.

In **Presentation controls → Layout & lyrics**, adjust **Playback bar opacity**. Lower values reveal more of the Theatre background. The default is 45%.

In **Background visualizer**, choose **Fine spectrum bars** for 120 bars by default. **Bar count** stores a separate value from 12 to 192 for each bar style. **Colour palette** offers Catnap, Rainbow, Multispectral, Green to red, Sunset, Ice blue and Custom tint.

## Browser-only Suno MCP test

Open **Show controls → Browser-only Suno MCP test → Test browser-only Suno MCP** in the profile already signed into Suno. Suno requests library write permission for playlist listing. This check reads one playlist and displays the connection stages. Keep Show controls open during approval.

## Run a show

Extract the ZIP. In the browser’s Extensions page, enable Developer mode and use **Load unpacked**. Select the folder containing **manifest.json**. The Catnap toolbar button opens **Show controls**. On a Suno playlist, open Theatre and choose **Queue** to carry the selected playlist into setup.

1. Enter your Theatre host name. It is saved in this browser profile as you type. Choose **Queue only** for an independent show or **Existing Suno playlist** to import its tracks in the displayed order. A new, empty, shared, or partially populated playlist works as a base.
2. Choose **Start new show**. Paste one or more song links in **Add songs**. Enter a requestor when you want Fairplay to group their requests.
3. Move, hold, release, or remove upcoming tracks. **Load** stages a track quietly. **Play** starts it. **Autoplay next** is optional. Fairplay starts enabled and holds a repeated requestor’s later track until their earlier track finishes.
4. **Presentation** opens the Media Board, quick visuals, colours, show screens, lyrics and artwork controls. **Open show playlist** opens the hosted running order. Upload a cover or banner in Show controls. When available, the Suno cover follows the base playlist.
5. Choose **End show** and confirm to finalize the Catnap page. The page retains the played tracks and remaining running order with their status.

## Discord announcements

Open **Theatre controls → Announcements setup**. The setup follows the show queue or the Suno playlist in that Theatre. Choose **Find Discord tabs**, select your Discord text channel, and choose **Start announcements**. A queue can announce a loaded track or a track that starts playing. A Suno playlist announces when playback starts. The red Announcements light opens the connection or delivery status. The session continues after the settings panel closes.

This Community preview includes Chromium’s debugger permission for the verified keyboard submit in the selected Discord text tab. Discord site access is requested when you use the controls. [Chromium debugger permission](https://developer.chrome.com/docs/extensions/reference/api/debugger)

## Sources and optional Suno

Use Suno song links in either format (short Share link or full song URL). Add songs also accepts YouTube, Rumble, SoundCloud, Spotify, Mureka, Treblo, Mozart, Flow Music and direct HTTPS audio and video links. Provider players can require their own Play click or account access. Tracks from additional sources stay in the Catnap queue.

Show controls fills in Suno song titles, artist credits and artwork from the base playlist or the public song page. Open Show controls to pick up details for tracks already in the active queue.

**Import only** keeps the source Suno playlist read-only. Songs added with **Add songs** appear in Theatre’s **Show queue** and on the Catnap show page. Use **Open Theatre** in Show controls to reconnect a Theatre that is showing the standalone **Suno playlist** view.

Paste a Rumble watch link to load its title, cover and channel credit. For a single Rumble link, **Artist credit** lets you name the performer separately. **Play** opens Rumble in the full Theatre window. If Rumble asks for another Play click, use its own controls. Hover at the middle of the right edge for **Exit video**, which returns to the artwork layout. Use **Mark played** to advance if the player does not report its ending.

After a Suno sync, Load uses the native Suno row once Theatre can verify the exact song in the linked playlist. Suno songs that need the embedded player retain their full-size artwork and show player controls below it.

For Suno playlist writes, first sign into Suno in the same browser profile. Open **Optional Suno playlist connection** and select **Check signed-in Suno**. Theatre checks the library’s playlist controls before enabling **New Suno playlist**. Existing playlists work read-only even if the connection fails. **Import only** reads the selected base. **Import and append** also adds eligible Suno tracks to a playlist you own. Theatre remains the authority for show order, holds and fair rotation.

Community pages list the host name and the public queue in the [Catnap Show Archive](https://catnapradio.com/shows/). Creating the page takes no additional login. The hosting browser automatically keeps the receipt for updates. Requestor names and signed file links remain local.

See LICENSE, NOTICE and LICENSING.md for terms and branding rights.
