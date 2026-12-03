using System;
using System.Linq;

namespace StreamCheck
{
    enum Signal { Waiting, Good, Caution, Bad }

    sealed class Light
    {
        public readonly Signal Signal;
        public readonly string Text;
        public Light(Signal signal, string text) { Signal = signal; Text = text; }
    }

    sealed class DashboardState
    {
        public string Headline = "Checking your stream";
        public string Hint = "Go ahead and stream as usual.";
        public Light Router, Internet, Discord;
        public double? Cpu, Memory;

        public static DashboardState Read(Sample[] recent, ServiceReading[] sites, double elapsed)
        {
            var now = recent.LastOrDefault();
            var state = new DashboardState
            {
                Router = new Light(Signal.Waiting, "Checking…"),
                Internet = new Light(Signal.Waiting, "Checking…"),
                Discord = GetDiscord(sites),
                Cpu = now?.Cpu,
                Memory = now?.Memory
            };
            if (now == null || elapsed - now.Elapsed > 8)
            {
                if (elapsed >= 8) state.Headline = "PC check is taking a while";
                return state;
            }

            state.Router = GetRouter(recent);
            state.Internet = GetInternet(recent);
            if (state.Router.Signal == Signal.Bad)
                state.Set("Router check lost its replies", "Check that your Wi-Fi or network cable is connected.");
            else if (state.Internet.Signal == Signal.Bad)
                state.Set("Internet check lost its replies", "Check whether other sites still load.");
            else if (state.Discord.Signal == Signal.Bad)
                state.Set("Discord may be having trouble", "Mark the glitch and save a report.");
            else if (recent.Count(s => s.Cpu >= 90) >= 2 || recent.Count(s => s.Core >= 98) >= 3)
                state.Set("Your PC is working hard", "Try closing a game or app you aren't using.");
            else if (recent.Count(s => s.Memory >= 92) >= 2)
                state.Set("Your PC is low on memory", "Try closing a few unused tabs.");
            else if (recent.Any(s => s.Audio == AudioState.Changed) || now.Audio == AudioState.Missing)
                state.Set("Windows sound output changed", "Check where your sound is playing.");
            else if (state.Router.Signal == Signal.Caution && state.Router.Text == "Shaky")
                state.Set("Router replies are uneven", "Mark a glitch if the sound cuts out.");
            else if (state.Internet.Signal == Signal.Caution && state.Internet.Text == "Shaky")
                state.Set("Internet replies are uneven", "Mark a glitch if the sound cuts out.");
            else if (state.Router.Signal == Signal.Good && state.Internet.Signal == Signal.Good && state.Discord.Signal == Signal.Good)
                state.Set("Looks steady", "Keep streaming. Mark a glitch if you hear one.");
            else if (recent.Length >= 3)
                state.Set("Keep streaming", "Mark a glitch if the sound cuts out or changes speed.");
            return state;
        }

        void Set(string headline, string hint) { Headline = headline; Hint = hint; }

        static Light GetRouter(Sample[] recent)
        {
            if (recent.Last().Link == "No IPv4 route" && recent.Count(s => s.Link == "No IPv4 route") >= 2)
                return new Light(Signal.Bad, "No IPv4 route");
            var pings = recent.Select(s => s.Router).ToArray();
            if (pings.All(p => p.State != ProbeState.Reply))
                return new Light(recent.Length < 3 ? Signal.Waiting : Signal.Caution, recent.Length < 3 ? "Checking…" : "No ping reply");
            if (pings.Length >= 4 && pings.Skip(pings.Length - 3).All(p => p.State == ProbeState.NoReply))
                return new Light(Signal.Bad, "Replies stopped");
            if (Trouble(pings, 30) >= 2) return new Light(Signal.Caution, "Shaky");
            return new Light(Signal.Good, PingText(pings.Last(p => p.State == ProbeState.Reply)));
        }

        static Light GetInternet(Sample[] recent)
        {
            var first = recent.Select(s => s.Cloudflare).ToArray();
            var second = recent.Select(s => s.Google).ToArray();
            var replies = recent.SelectMany(s => new[] { s.Cloudflare, s.Google })
                .Where(p => p.State == ProbeState.Reply).ToArray();
            if (recent.Length >= 4 && replies.Length > 0 && recent.Skip(recent.Length - 3)
                .All(s => s.Cloudflare.State == ProbeState.NoReply && s.Google.State == ProbeState.NoReply))
                return new Light(Signal.Bad, "Replies stopped");
            if (replies.Length == 0)
                return new Light(recent.Length < 3 ? Signal.Waiting : Signal.Caution, recent.Length < 3 ? "Checking…" : "No ping reply");
            if (Trouble(first, 150) >= 2 && Trouble(second, 150) >= 2)
                return new Light(Signal.Caution, "Shaky");
            if (Trouble(first, 150) >= 2 || Trouble(second, 150) >= 2)
                return new Light(Signal.Caution, "One ping shaky");
            return new Light(Signal.Good, PingText(replies.Last()));
        }

        static int Trouble(Probe[] readings, int slowMs)
        {
            return readings.Count(p => p.State == ProbeState.NoReply || (p.State == ProbeState.Reply && p.Milliseconds >= slowMs));
        }

        static string PingText(Probe reply) { return reply.Milliseconds < 1 ? "<1 ms" : reply.Milliseconds + " ms"; }

        static Light GetDiscord(ServiceReading[] services)
        {
            var discord = services.FirstOrDefault(s => s.Site == ServiceChecks.Discord);
            var status = services.FirstOrDefault(s => s.Site == ServiceChecks.StatusFeed);
            if (status != null && status.DiscordStatus != null)
            {
                if (status.DiscordStatus.Contains("_outage")) return new Light(Signal.Bad, "Reported outage");
                if (status.DiscordStatus.Contains("degraded_performance") || status.DiscordStatus.Contains("under_maintenance"))
                    return new Light(Signal.Caution, "Reported trouble");
            }
            if (discord == null) return new Light(Signal.Waiting, "Checking…");
            if (discord.Reached) return new Light(Signal.Good, "Site reached");
            if (discord.Limited) return new Light(Signal.Caution, "Check limited");
            return new Light(Signal.Caution, "Site check failed");
        }
    }
}
