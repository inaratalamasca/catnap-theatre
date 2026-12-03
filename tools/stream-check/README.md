# Stream Check for Windows

[Download page](https://catnapradio.com/theatre/stream-check/) · [Stream Check 1.2.0 release](https://github.com/inaratalamasca/catnap-theatre/releases/tag/stream-check-v1.2.0)

Stream Check is a portable Windows utility for audio dropouts and changes in playback speed during a Discord stream. It runs alongside Suno, Discord, or another player. Extract the ZIP, open **Stream-Check.exe**, and stream as usual. Click the matching glitch button when the host hears it locally or a listener reports it. Click **Send report** to submit it privately and get a receipt code. **Save a copy** keeps a Markdown report on your computer.

## What it measures

- Every two seconds it reads Windows CPU load, available RAM, selected browser, Discord and audio-engine CPU activity, adapter counters, and default multimedia output changes.
- It pings the selected IPv4 adapter's gateway, Cloudflare at `1.1.1.1`, and Google at `8.8.8.8`. A target that filters ICMP can show no replies. The report flags missing readings separately and shows the samples closest to each mark.
- About once a minute, it checks the public Discord, Suno and AIU Uploader endpoints and reads Discord’s public Voice, Web and API status. HTTPS checks do not log in.
- Reports stay on the computer until you choose to send one. Sent diagnostic reports are kept for 14 days in the private Catnap inbox. They contain no audio, browser content, endpoint IDs, private IP addresses or credentials. The app does not require a Catnap account, installation, or admin rights.
- This measures the Windows host and IPv4 probes. Discord media traffic, browser playback buffers, individual app audio routes, GPU load, and listener connections are outside the check. Brief spikes can fall between samples.

## Build and release

The app targets .NET Framework 4.8, which Windows 11 includes. Use a current .NET SDK to build it from the repository root.

```bash
dotnet build tools/stream-check/StreamCheck.csproj --configuration Release
dotnet run --project tools/stream-check/tests/ReportSmoke.csproj --configuration Release -- --live
```

Run the second command on Windows. The `Stream Check for Windows` GitHub Actions workflow runs these checks and packages the resulting executable, license and notice. Publish the ZIP and its SHA-256 file under a standalone tag such as `stream-check-v1.2.0`. Use the matching ZIP on the CatnapRadio.com download page and keep the Theatre extension version separate.

To update the utility, change `Program.Version` and the application manifest version, then update the website's release links for the new version. The executable is unsigned and may be blocked by Smart App Control. Use the browser check on the download page if Windows blocks it.

First-party code follows the repository's [license](../../LICENSE) and [notice](../../NOTICE).
