using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Net;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

namespace StreamCheck
{
    sealed class ServiceReading
    {
        public string Site, Failure, DiscordStatus;
        public DateTimeOffset Time;
        public int? Code;
        public long Milliseconds;

        public bool Reached { get { return Code >= 200 && Code < 400; } }
        public bool Limited { get { return Code == 401 || Code == 403 || Code == 405 || Code == 429; } }
    }

    // Each round sends one small HTTPS request per site, without cookies, credentials or redirects.
    sealed class ServiceChecks
    {
        public const string Discord = "Discord";
        public const string StatusFeed = "Discord status";
        const string StatusAddress = "https://discordstatus.com/api/v2/summary.json";
        static readonly KeyValuePair<string, string>[] Targets =
        {
            new KeyValuePair<string, string>(Discord, "https://discord.com/api/v10/gateway"),
            new KeyValuePair<string, string>(StatusFeed, StatusAddress),
            new KeyValuePair<string, string>("Suno", "https://suno.com/"),
            new KeyValuePair<string, string>("AIU Uploader", "https://uploader.aiu.fm/")
        };
        readonly List<ServiceReading> log = new List<ServiceReading>();
        readonly ManualResetEventSlim stopped = new ManualResetEventSlim();

        public void Start()
        {
            Task.Run(() =>
            {
                while (!stopped.IsSet)
                {
                    var round = Targets.Select(site => Task.Run(() => Read(site.Key, site.Value))).ToArray();
                    Task.WaitAll(round);
                    lock (log) log.AddRange(round.Select(task => task.Result));
                    if (stopped.Wait(TimeSpan.FromSeconds(60))) break;
                }
            });
        }

        public void Stop() { stopped.Set(); }
        public ServiceReading[] Snapshot() { lock (log) return log.ToArray(); }
        public ServiceReading[] Latest()
        {
            lock (log) return log.Skip(Math.Max(0, log.Count - Targets.Length)).ToArray();
        }

        internal static ServiceReading Read(string site, string address)
        {
            var elapsed = Stopwatch.StartNew();
            var result = new ServiceReading { Site = site, Time = DateTimeOffset.Now };
            try
            {
                var request = (HttpWebRequest)WebRequest.Create(address);
                request.AllowAutoRedirect = false;
                request.Timeout = 4000;
                request.ReadWriteTimeout = 4000;
                request.UserAgent = "CatnapRadio-StreamCheck/" + Program.Version;
                request.Method = site == "AIU Uploader" || site == StatusFeed ? "GET" : "HEAD";
                // The uploader uses a GET route. The response headers suffice for its reachability check.
                using (var response = (HttpWebResponse)request.GetResponse())
                {
                    result.Code = (int)response.StatusCode;
                    result.Milliseconds = elapsed.ElapsedMilliseconds;
                    if (site == StatusFeed && result.Code == 200) result.DiscordStatus = ReadDiscordStatus(response);
                }
            }
            catch (WebException e)
            {
                using (var response = e.Response as HttpWebResponse)
                    if (response != null) result.Code = (int)response.StatusCode;
                result.Failure = e.Status.ToString();
            }
            catch (Exception) { result.Failure = "ReadingUnavailable"; }
            if (result.Milliseconds == 0) result.Milliseconds = elapsed.ElapsedMilliseconds;
            return result;
        }

        static string ReadDiscordStatus(HttpWebResponse response)
        {
            const int limit = 65536;
            using (var body = response.GetResponseStream())
            {
                var bytes = new byte[limit + 1];
                int count = 0;
                while (count < bytes.Length)
                {
                    int added = body.Read(bytes, count, bytes.Length - count);
                    if (added == 0) break;
                    count += added;
                }
                return count > limit ? null : ParseDiscordStatus(Encoding.UTF8.GetString(bytes, 0, count));
            }
        }

        internal static string ParseDiscordStatus(string json)
        {
            var read = new JavaScriptSerializer().DeserializeObject(json) as Dictionary<string, object>;
            object values;
            if (read == null || !read.TryGetValue("components", out values) || !(values is object[] rows)) return null;
            var components = rows.OfType<Dictionary<string, object>>().ToArray();
            var expected = new[] { "API", "Voice", "Web" };
            var recognized = new[] { "operational", "degraded_performance", "partial_outage", "major_outage", "under_maintenance" };
            var clean = new List<string>();
            foreach (string name in expected)
            {
                var component = components.FirstOrDefault(c => c.ContainsKey("name") && c["name"] as string == name);
                object status;
                if (component == null || !component.TryGetValue("status", out status) || !recognized.Contains(status as string))
                    return null;
                clean.Add(name + "=" + status);
            }
            return string.Join(", ", clean);
        }

    }
}
