using System;
using System.Collections.Generic;
using System.Linq;
using System.Net.Http;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

namespace StreamCheck
{
    static class ReportSubmission
    {
        const string Inbox = "https://catnapradio.com/theatre/stream-check/api/reports";

        // Send diagnostic data only. The report is never posted until the user clicks Send report.
        public static string Build(DateTimeOffset started, DateTimeOffset saved, Sample[] samples, Mark[] marks,
            ServiceReading[] services, string system)
        {
            return Serializer().Serialize(new
            {
                edition = "windows",
                version = Program.Version,
                startedUtc = started.UtcDateTime.ToString("o"),
                savedUtc = saved.UtcDateTime.ToString("o"),
                system,
                glitchMarks = marks.Select(mark => new
                {
                    time = mark.Time.UtcDateTime.ToString("o"),
                    elapsedMs = (long)Math.Round(mark.Elapsed * 1000),
                    heardBy = mark.Who == "Host heard the glitch" ? "host" : "listener"
                }).ToArray(),
                samples = samples.Select(sample => new
                {
                    time = sample.Time.UtcDateTime.ToString("o"),
                    elapsedMs = (long)Math.Round(sample.Elapsed * 1000),
                    cpu = sample.Cpu,
                    core = sample.Core,
                    memory = sample.Memory,
                    freeMiB = sample.FreeMiB,
                    upMbps = sample.Up,
                    downMbps = sample.Down,
                    errors = sample.Errors,
                    discards = sample.Discards,
                    link = sample.Link,
                    apps = sample.Apps,
                    audio = sample.Audio.ToString(),
                    routeChanged = sample.RouteChanged,
                    splitRoute = sample.SplitRoute,
                    collectorSlow = sample.CollectorSlow,
                    router = Ping(sample.Router),
                    cloudflare = Ping(sample.Cloudflare),
                    google = Ping(sample.Google)
                }).ToArray(),
                services = services.Select(service => new
                {
                    site = service.Site,
                    time = service.Time.UtcDateTime.ToString("o"),
                    http = service.Code,
                    milliseconds = service.Milliseconds,
                    reason = service.Failure,
                    outcome = service.Reached ? "ok" : service.Limited ? "limited" :
                        service.Code.HasValue ? "http_error" : "unreachable",
                    components = Components(service.DiscordStatus)
                }).ToArray()
            });
        }

        static object Ping(Probe probe)
        {
            return new { state = probe.State.ToString(), milliseconds = probe.Milliseconds, reason = probe.Result };
        }

        static Dictionary<string, string> Components(string status)
        {
            if (status == null) return null;
            return status.Split(new[] { ", " }, StringSplitOptions.None)
                .Select(value => value.Split('=')).ToDictionary(parts => parts[0], parts => parts[1]);
        }

        public static async Task<string> SendAsync(string report)
        {
            using (var handler = new HttpClientHandler { AllowAutoRedirect = false, UseCookies = false })
            using (var client = new HttpClient(handler) { Timeout = TimeSpan.FromSeconds(15), MaxResponseContentBufferSize = 4096 })
            using (var body = new StringContent(report, Encoding.UTF8, "application/json"))
            using (var reply = await client.PostAsync(Inbox, body))
            {
                reply.EnsureSuccessStatusCode();
                var receipt = Serializer().Deserialize<Dictionary<string, string>>(await reply.Content.ReadAsStringAsync());
                string code;
                if (receipt == null || !receipt.TryGetValue("code", out code) || code == null ||
                    !Regex.IsMatch(code, @"\A[A-F0-9]{10}\z"))
                    throw new InvalidOperationException("Missing report receipt.");
                return code;
            }
        }

        static JavaScriptSerializer Serializer()
        {
            return new JavaScriptSerializer { MaxJsonLength = 4 * 1024 * 1024 };
        }
    }
}
