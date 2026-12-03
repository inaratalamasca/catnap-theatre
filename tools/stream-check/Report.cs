using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text;

namespace StreamCheck
{
    sealed class Mark
    {
        public DateTimeOffset Time;
        public double Elapsed;
        public string Who;
    }

    static class Report
    {
        static readonly CultureInfo Culture = CultureInfo.InvariantCulture;
        const int HighCpu = 90, HighCore = 95, LowMemoryMiB = 512;
        const int MarkerWindow = 6;
        static readonly string[] ProbeNames = { "Router", "Cloudflare", "Google" };

        sealed class ProbeSummary
        {
            public int Replies, Misses, Unavailable, High;
            public double Median, Peak, Threshold;
            public string Description
            {
                get
                {
                    if (Replies == 0)
                    {
                        if (Misses == 0) return "unavailable (no usable probe)";
                        return "no replies (" + Misses + " attempts, " + Unavailable +
                            " unavailable). ICMP may be filtered or the path may be unreachable.";
                    }
                    string status = Misses + High > 0 ? "check the timing" :
                        Replies < 5 || Unavailable > Replies ? "limited readings" : "steady replies";
                    return string.Format(Culture,
                        "{0}. Replies {1}/{2}, no reply {3}, unavailable {4}. Typical {5:0.#} ms, peak {6:0} ms, slow replies {7} (>= {8:0.#} ms).",
                        status, Replies, Replies + Misses, Misses, Unavailable, Median, Peak, High, Threshold);
                }
            }
        }

        static Probe GetProbe(Sample sample, int index)
        {
            switch (index)
            {
                case 0: return sample.Router;
                case 1: return sample.Cloudflare;
                default: return sample.Google;
            }
        }

        static ProbeSummary ProbeResults(Sample[] samples, int index)
        {
            var values = samples.Select(s => GetProbe(s, index)).ToArray();
            var timings = values.Where(p => p.State == ProbeState.Reply).Select(p => p.Milliseconds)
                .OrderBy(ms => ms).ToArray();
            int n = timings.Length;
            double typical = n == 0 ? 0 : (timings[n / 2] + timings[(n - 1) / 2]) / 2.0;
            double threshold = index == 0 ? Math.Min(30, typical + 20) : Math.Min(150, typical + 60);
            return new ProbeSummary
            {
                Replies = n,
                Misses = values.Count(p => p.State == ProbeState.NoReply),
                Unavailable = values.Count(p => p.State == ProbeState.Unavailable),
                Median = typical,
                Peak = n == 0 ? 0 : timings[n - 1],
                Threshold = threshold,
                High = timings.Count(ms => ms >= threshold)
            };
        }

        public static string Save(string content, DateTimeOffset time)
        {
            var folders = new[]
            {
                Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),
                Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments),
                Path.GetTempPath()
            };
            string name = "Stream-Check-Report-" + time.ToString("yyyyMMdd-HHmmss", Culture) +
                "-" + Guid.NewGuid().ToString("N").Substring(0, 6) + ".md";
            foreach (string folder in folders.Where(f => !string.IsNullOrEmpty(f)).Distinct())
            {
                string path = Path.Combine(folder, name);
                bool created = false;
                try
                {
                    var stream = new FileStream(path, FileMode.CreateNew, FileAccess.Write);
                    created = true;
                    using (stream)
                    using (var writer = new StreamWriter(stream, new UTF8Encoding(true)))
                        writer.Write(content);
                    return path;
                }
                catch (IOException) { }
                catch (UnauthorizedAccessException) { }
                if (created)
                {
                    try { File.Delete(path); }
                    catch (Exception) { }
                }
            }
            throw new IOException("Windows could not write the report to Desktop, Documents, or temporary files.");
        }

        public static string Build(DateTimeOffset start, DateTimeOffset end, Sample[] samples, Mark[] marks,
            string system, string version, ServiceReading[] services = null)
        {
            var result = new StringBuilder();
            var probes = Enumerable.Range(0, ProbeNames.Length).Select(i => ProbeResults(samples, i)).ToArray();
            result.AppendLine("# Catnap Radio Stream Check · " + version);
            result.AppendLine(system);
            result.AppendLine("Started " + Timestamp(start) + "   Report saved " + Timestamp(end));
            result.AppendLine(samples.Length + " samples (about every 2 seconds)   |   " + marks.Length + " glitch marks");
            if (samples.Length < 10) result.AppendLine("Short run. Aim for at least a minute while streaming.");
            result.AppendLine();
            result.AppendLine("## WHAT WINDOWS SAW");
            for (int i = 0; i < probes.Length; i++)
                result.AppendLine(ProbeNames[i] + " ping: " + probes[i].Description);
            result.AppendLine("IPv4 adapter: " + (samples.Length == 0 ? "unavailable" :
                string.Join(", ", samples.Select(s => s.Link).Distinct())));
            result.AppendLine("Route/adapter state changes: " + samples.Count(s => s.RouteChanged) +
                ". Different IPv4 routes to the two public targets: " + samples.Count(s => s.SplitRoute) + " samples.");
            result.AppendLine("Adapter errors: " + AdapterTotal(samples.Select(s => s.Errors)) +
                ". Adapter discards: " + AdapterTotal(samples.Select(s => s.Discards)) + ".");
            result.AppendLine("Peak adapter traffic: " + Number(samples.Max(s => s.Up), " Mbps up") + " / " +
                Number(samples.Max(s => s.Down), " Mbps down") + " (all apps on the sampled adapter).");
            result.AppendLine(LoadSummary("CPU", samples.Select(s => s.Cpu), HighCpu));
            result.AppendLine(LoadSummary("Busiest logical core", samples.Select(s => s.Core), HighCore));
            int memCount = samples.Count(s => s.FreeMiB.HasValue);
            result.AppendLine(memCount == 0 ? "Available RAM: unavailable." :
                "Available RAM: lowest " + samples.Min(s => s.FreeMiB) + " MiB. Below " + LowMemoryMiB + " MiB in " +
                    samples.Count(s => s.FreeMiB < LowMemoryMiB) + "/" + memCount + " readings.");
            result.AppendLine("Default multimedia output: present in " +
                samples.Count(s => s.Audio == AudioState.Present || s.Audio == AudioState.Changed) +
                ", switched or returned in " + samples.Count(s => s.Audio == AudioState.Changed) +
                ", missing in " + samples.Count(s => s.Audio == AudioState.Missing) +
                ", unavailable in " + samples.Count(s => s.Audio == AudioState.Unavailable) + " readings.");
            result.AppendLine("Slow or incomplete collector samples: " + samples.Count(s => s.CollectorSlow) + ".");
            result.AppendLine();

            result.AppendLine("## GLITCH MARKS");
            if (marks.Length == 0) result.AppendLine("No marks. The timeline can also be matched to a listener's clock time.");
            foreach (var mark in marks)
            {
                var nearby = samples.Where(s => Math.Abs(s.Elapsed - mark.Elapsed) <= MarkerWindow).ToArray();
                result.AppendLine(Timestamp(mark.Time) + "  " + mark.Who);
                if (nearby.Length == 0) result.AppendLine("  No sample within " + MarkerWindow + " seconds.");
                foreach (var sample in nearby)
                {
                    string offset = (sample.Elapsed - mark.Elapsed).ToString("+0.0;-0.0;0.0", Culture);
                    result.AppendLine("  " + offset + "s  " + Detail(sample) + Flags(sample, probes));
                }
            }
            result.AppendLine();
            result.AppendLine("## Public site checks");
            result.AppendLine();
            result.AppendLine("These checks test public HTTPS responses. They do not sign in, check uploader authorization, or measure live media transport.");
            result.AppendLine();
            if (services == null || services.Length == 0)
                result.AppendLine("No completed HTTPS round before this report was saved.");
            else
            {
                result.AppendLine("```text");
                foreach (var site in services)
                    result.AppendLine(Timestamp(site.Time) + "  " + site.Site + " | HTTP " + (site.Code?.ToString() ?? "n/a") +
                        " | " + site.Milliseconds + " ms" + (site.Failure == null ? "" : " | " + site.Failure) +
                        (site.DiscordStatus == null ? "" : " | published " + site.DiscordStatus));
                result.AppendLine("```");
            }
            result.AppendLine();
            result.AppendLine("## HOW TO READ THIS");
            result.AppendLine();
            result.AppendLine("For a human or AI diagnosis, match glitch timestamps to the samples and note which findings support");
            result.AppendLine("a PC, router, upstream, or service issue. State where the evidence is inconclusive and suggest one");
            result.AppendLine("next test that separates the most likely causes. Treat an isolated slow or missed ping as weak evidence.");
            result.AppendLine();
            result.AppendLine("A mark records when you clicked. A listener hears the stream after a delay, so look just before the mark too.");
            result.AppendLine("Router trouble near a mark puts the local link in focus. Router steady with both public probes");
            result.AppendLine("showing trouble puts the upstream path in focus, especially when both targets use the same adapter.");
            result.AppendLine("One target alone can filter or delay pings. Adapter discards can also occur during ordinary traffic.");
            result.AppendLine("CPU/RAM thresholds are clues. A default output change matters only if the playback or capture uses it.");
            result.AppendLine("Pings sample IPv4 reachability. Discord media, browser buffers, GPU load, sub-second audio stalls,");
            result.AppendLine("per-app audio routing and the listener's connection are outside this check.");
            result.AppendLine("If local Suno playback is clean during listener glitches, replay the same song to the same");
            result.AppendLine("listener in Discord's Windows app while leaving Suno in the same browser. Compare both reports.");
            result.AppendLine();
            result.AppendLine("## TIMELINE");
            result.AppendLine();
            result.AppendLine("Apps shows browser/Discord/audio-engine CPU as a share of PC capacity. n/a means unavailable.");
            result.AppendLine("The checker sends tiny pings to the router, 1.1.1.1 and 8.8.8.8. It captures no audio or browser data.");
            result.AppendLine();
            result.AppendLine("```text");
            foreach (var sample in samples)
                result.AppendLine(Timestamp(sample.Time) + "  " + Detail(sample) + Flags(sample, probes));
            result.AppendLine("```");
            return result.ToString();
        }

        static string Timestamp(DateTimeOffset time) { return time.ToString("yyyy-MM-dd HH:mm:ss.fff zzz", Culture); }
        static string Number(double? value, string unit)
        {
            return value.HasValue ? value.Value.ToString("0.##", Culture) + unit : "n/a";
        }

        static string AdapterTotal(IEnumerable<long?> values)
        {
            var available = values.Where(v => v.HasValue).ToArray();
            return available.Length == 0 ? "unavailable" :
                available.Sum().ToString() + " across " + available.Length + " measured intervals";
        }

        static string LoadSummary(string label, IEnumerable<double?> values, int threshold)
        {
            var available = values.Where(v => v.HasValue).ToArray();
            return available.Length == 0 ? label + ": unavailable." : label + ": peak " + Number(available.Max(), "%") +
                ". At or above " + threshold + "% in " + available.Count(v => v >= threshold) + "/" + available.Length + " readings.";
        }

        static string Show(Probe probe)
        {
            switch (probe.State)
            {
                case ProbeState.Reply: return probe.Milliseconds + "ms";
                case ProbeState.NoReply: return probe.Result == null ? "no reply" : "no reply (" + probe.Result + ")";
                default: return probe.Result == null ? "n/a" : "n/a (" + probe.Result + ")";
            }
        }

        static string Detail(Sample s)
        {
            return "router " + Show(s.Router) + " | CF " + Show(s.Cloudflare) + " | Google " + Show(s.Google) +
                " | CPU " + Number(s.Cpu, "%") + " / core " + Number(s.Core, "%") +
                " | RAM " + (s.Memory.HasValue ? s.Memory + "% used" : "n/a") +
                ", " + (s.FreeMiB.HasValue ? s.FreeMiB + " MiB free" : "free memory n/a") +
                " | " + s.Link + " " + Number(s.Up, " up") + "/" + Number(s.Down, " down") + " Mbps" +
                " | adapter err/drop " + (s.Errors.HasValue ? s.Errors.ToString() : "n/a") + "/" +
                (s.Discards.HasValue ? s.Discards.ToString() : "n/a") +
                " | audio " + s.Audio + (s.Apps.Length == 0 ? "" : " | " + s.Apps);
        }

        static string Flags(Sample s, ProbeSummary[] probes)
        {
            var flags = new List<string>();
            for (int i = 0; i < probes.Length; i++)
            {
                var p = GetProbe(s, i);
                if (p.State == ProbeState.NoReply && probes[i].Replies > 0) flags.Add(ProbeNames[i] + " missed");
                if (p.State == ProbeState.Reply && p.Milliseconds >= probes[i].Threshold) flags.Add(ProbeNames[i] + " slow");
            }
            if (s.Cpu >= HighCpu) flags.Add("high CPU");
            if (s.Core >= HighCore) flags.Add("busy core");
            if (s.FreeMiB < LowMemoryMiB) flags.Add("low available RAM");
            if (s.Errors > 0 || s.Discards > 0) flags.Add("adapter errors/discards rose");
            if (s.RouteChanged) flags.Add("IPv4 route/adapter changed");
            if (s.SplitRoute) flags.Add("different public IPv4 routes");
            if (s.Audio == AudioState.Changed || s.Audio == AudioState.Missing) flags.Add("default output " + s.Audio.ToString().ToLowerInvariant());
            if (s.CollectorSlow) flags.Add("collector slow/incomplete");
            return flags.Count == 0 ? "" : "  [" + string.Join(", ", flags) + "]";
        }
    }
}
