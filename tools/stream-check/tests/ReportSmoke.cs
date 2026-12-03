using System;
using System.Linq;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Windows.Forms;
using System.Diagnostics;
using System.Threading;
using StreamCheck;

static class ReportSmoke
{
    static readonly DateTimeOffset Start = new DateTimeOffset(2026, 12, 2, 15, 0, 0, TimeSpan.FromHours(-8));
    static Probe Reply(long ms) { return new Probe { State = ProbeState.Reply, Milliseconds = ms }; }
    static void Contains(string actual, string expected)
    {
        if (!actual.Contains(expected)) throw new Exception("Missing report detail: " + expected);
    }
    static void Excludes(string actual, string unexpected)
    {
        if (actual.Contains(unexpected)) throw new Exception("Unexpected report detail: " + unexpected);
    }

    [STAThread]
    static void Main(string[] args)
    {
        var empty = Report.Build(Start, Start, new Sample[0], new Mark[0], "Windows 11", "1.0.0");
        Contains(empty, "0 samples");
        Contains(empty, "No marks");
        Contains(empty, "unavailable (no usable probe)");
        Contains(empty, "CPU: unavailable");

        var data = Enumerable.Range(0, 18).Select(i => new Sample {
            Time = Start.AddSeconds(i * 2), Elapsed = i * 2, Cpu = i == 6 ? 91 : 5,
            Core = i == 6 ? 98 : 20, FreeMiB = i == 6 ? 400 : 1024, Link = "Wi-Fi/Up",
            Audio = i == 6 ? AudioState.Changed : AudioState.Present,
            Cloudflare = Reply(i == 6 ? 175 : 40), Google = Reply(33),
            Router = Reply(1), Errors = i == 6 ? 3 : 0, Discards = 0
        }).ToArray();
        data[6].Google = new Probe { State = ProbeState.NoReply };
        data[6].RouteChanged = true;
        data[17].Router = new Probe { State = ProbeState.Unavailable };
        var marks = new[] {
            new Mark { Elapsed = 13, Time = Start.AddSeconds(13), Who = "Listener reported a glitch" },
            new Mark { Elapsed = 95, Time = Start.AddSeconds(95), Who = "Host heard the glitch" }
        };
        string report = Report.Build(Start, Start.AddSeconds(100), data, marks, "Windows 11", "1.0.0");
        Contains(report, "Router ping: steady replies. Replies 17/17, no reply 0, unavailable 1");
        Contains(report, "Cloudflare ping: check the timing. Replies 18/18");
        Contains(report, "Google ping: check the timing. Replies 17/18, no reply 1");
        Contains(report, "Adapter errors: 3 across 18 measured intervals");
        Contains(report, "switched or returned in 1");
        Contains(report, "2026-12-02 15:00:13.000 -08:00  Listener reported a glitch");
        Contains(report, "  -1.0s  router 1ms | CF 175ms | Google no reply");
        Contains(report, "[Cloudflare slow, Google missed, high CPU, busy core, low available RAM");
        Contains(report, "No sample within 6 seconds.");

        foreach (var sample in data) sample.Router = new Probe { State = ProbeState.NoReply };
        string blockedRouter = Report.Build(Start, Start.AddMinutes(1), data, marks, "Windows 11", "1.0.0");
        Contains(blockedRouter, "Router ping: no replies (18 attempts, 0 unavailable). ICMP may be filtered");
        Excludes(blockedRouter, "Router missed");
        Console.WriteLine("Passed: empty run, baseline, unavailable probes, blocked ICMP, correlated spikes, both marker paths.");
        CheckDashboard();
        if (args.Contains("--live")) CheckWindowsSampler();
        int screenshotFlag = Array.IndexOf(args, "--screenshots");
        if (screenshotFlag >= 0) CaptureScreenshots(args[screenshotFlag + 1]);
    }

    static Sample[] DemoSamples(bool shaky)
    {
        return Enumerable.Range(0, 5).Select(i => new Sample
        {
            Time = Start.AddSeconds(i * 2), Elapsed = i * 2, Link = "Wi-Fi/Up",
            Router = Reply(2), Cloudflare = Reply(shaky ? 178 : 24),
            Google = Reply(shaky ? 195 : 28), Cpu = shaky ? 37 : 22, Core = 45,
            FreeMiB = 4530, Memory = shaky ? 68 : 48, Audio = AudioState.Present
        }).ToArray();
    }

    static ServiceReading[] DemoSites()
    {
        var json = "{\"components\":[{\"name\":\"Voice\",\"status\":\"operational\"}," +
            "{\"name\":\"API\",\"status\":\"operational\"},{\"name\":\"Web\",\"status\":\"operational\"}]}";
        return new[]
        {
            new ServiceReading { Site = ServiceChecks.Discord, Code = 200 },
            new ServiceReading { Site = ServiceChecks.StatusFeed, Code = 200, DiscordStatus = ServiceChecks.ParseDiscordStatus(json) }
        };
    }

    static void CheckDashboard()
    {
        var sites = DemoSites();
        Contains(sites[1].DiscordStatus, "Voice=operational");
        var steady = DashboardState.Read(DemoSamples(false), sites, 8);
        if (steady.Headline != "Looks steady" || steady.Memory != 48) throw new Exception("Healthy dashboard.");
        var shaky = DashboardState.Read(DemoSamples(true), sites, 8);
        if (shaky.Internet.Signal != Signal.Caution || shaky.Router.Signal != Signal.Good)
            throw new Exception("Upstream condition misclassified.");
        var outage = new[] { sites[0], new ServiceReading { Site = ServiceChecks.StatusFeed, DiscordStatus = "Voice=major_outage" } };
        if (DashboardState.Read(DemoSamples(false), outage, 8).Discord.Signal != Signal.Bad)
            throw new Exception("Discord outage not shown.");
        var full = Report.Build(Start, Start.AddSeconds(8), DemoSamples(false), new Mark[0], "Windows", "1.1.0", sites);
        Contains(full, "Voice=operational");
        Contains(full, "48% used");
        Console.WriteLine("Passed: dashboard lights, service status and Markdown data.");
    }

    static void CaptureScreenshots(string directory)
    {
        Directory.CreateDirectory(directory);
        var siteFixture = DemoSites();
        foreach (var reading in siteFixture) reading.Time = Start;
        string submission = ReportSubmission.Build(Start, Start.AddSeconds(55), DemoSamples(false),
            new[] { new Mark { Time = Start.AddSeconds(8), Elapsed = 8, Who = "Listener reported a glitch" } },
            siteFixture, "Windows 11 24H2 (build 26100.4082) | 8 logical CPUs");
        Contains(submission, "\"edition\":\"windows\"");
        Contains(submission, "\"heardBy\":\"listener\"");
        File.WriteAllText(Path.Combine(directory, "windows-report-fixture.json"), submission);
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        using (var app = new MainWindow(preview: true))
        {
            app.Show();
            Application.DoEvents();
            foreach (bool shaky in new[] { false, true })
            {
                app.Present(DashboardState.Read(DemoSamples(shaky), DemoSites(), 8), TimeSpan.FromSeconds(shaky ? 92 : 54));
                if (shaky) app.AddMark("Listener reported a glitch");
                app.Refresh();
                using (var screenshot = new Bitmap(app.Width, app.Height))
                {
                    app.DrawToBitmap(screenshot, new Rectangle(Point.Empty, screenshot.Size));
                    screenshot.Save(Path.Combine(directory, shaky ? "stream-check-shaky.png" : "stream-check-steady.png"),
                        ImageFormat.Png);
                }
            }
            app.Close();
        }
        Console.WriteLine("Captured two screenshots of the Windows app with sample readings.");
    }

    static void CheckWindowsSampler()
    {
        var capture = new StreamCapture();
        try
        {
            var clock = Stopwatch.StartNew();
            capture.Start();
            while (capture.Count < 3 && clock.Elapsed < TimeSpan.FromSeconds(25))
                Thread.Sleep(200);

            var samples = capture.Snapshot();
            if (samples.Length < 3 || !samples.Any(s => s.Cpu >= 0 && s.Cpu <= 100) ||
                !samples.Any(s => s.FreeMiB > 0))
                throw new Exception("Windows sampler did not return three readings with valid CPU and RAM.");
            // Headless runners can lack a default audio output, and their network may filter ping.
            Console.WriteLine("Passed: live Windows sampling and report generation.");
            var report = Report.Build(capture.Started, DateTimeOffset.Now, samples, new Mark[0], "Windows", "smoke");
            Contains(report, "WHAT WINDOWS SAW");
        }
        finally { capture.Stop(); }
    }
}
