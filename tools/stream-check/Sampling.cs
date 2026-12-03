using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Net;
using System.Net.NetworkInformation;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;

namespace StreamCheck
{
    enum ProbeState { Unavailable, Reply, NoReply }
    enum AudioState { Unavailable, Present, Missing, Changed }

    struct Probe
    {
        public ProbeState State;
        public long Milliseconds;
        public string Result;
    }

    sealed class Sample
    {
        public DateTimeOffset Time;
        public double Elapsed;
        public double? Cpu, Core, Up, Down;
        public int? FreeMiB, Memory;
        public long? Errors, Discards;
        public string Link = "Unavailable", Apps = "";
        public bool RouteChanged, SplitRoute, CollectorSlow;
        public AudioState Audio;
        public Probe Router, Cloudflare, Google;
    }

    sealed class StreamCapture
    {
        public const int IntervalMs = 2000;
        public static readonly TimeSpan Limit = TimeSpan.FromHours(2);
        public readonly DateTimeOffset Started = DateTimeOffset.Now;
        public readonly Stopwatch Clock = Stopwatch.StartNew();
        readonly List<Sample> samples = new List<Sample>();
        volatile bool stopped;

        public int Count { get { lock (samples) return samples.Count; } }
        public Sample[] Snapshot() { lock (samples) return samples.ToArray(); }
        public Sample[] Recent()
        {
            lock (samples) return samples.GetRange(Math.Max(0, samples.Count - 5), Math.Min(5, samples.Count)).ToArray();
        }
        public void Stop() { stopped = true; }
        public void Start()
        {
            var worker = new Thread(Loop) { IsBackground = true, Name = "Stream sampling" };
            worker.SetApartmentState(ApartmentState.MTA);
            worker.Start();
        }

        void Loop()
        {
            using (var collector = new Collector())
            {
                while (!stopped && Clock.Elapsed < Limit)
                {
                    long began = Clock.ElapsedMilliseconds;
                    var sample = new Sample { Time = DateTimeOffset.Now, Elapsed = Clock.Elapsed.TotalSeconds };
                    try { collector.Take(sample); }
                    catch (Exception) { sample.CollectorSlow = true; }
                    sample.CollectorSlow |= Clock.ElapsedMilliseconds - began > IntervalMs;
                    lock (samples) samples.Add(sample);
                    // A slow provider can leave a gap. Skip missed intervals instead of making up samples.
                    long remaining = IntervalMs - (Clock.ElapsedMilliseconds - began);
                    if (!stopped && remaining > 0) Thread.Sleep((int)remaining);
                }
            }
        }
    }

    sealed class Collector : IDisposable
    {
        static readonly IPAddress Cloudflare = IPAddress.Parse("1.1.1.1");
        static readonly IPAddress Google = IPAddress.Parse("8.8.8.8");
        static readonly HashSet<string> TrackedApps = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            "chrome", "msedge", "brave", "firefox", "opera", "vivaldi", "chromium", "zen",
            "discord", "discordcanary", "discordptb", "audiodg"
        };

        readonly Counters cores = new Counters();
        readonly AudioEndpoint audio = new AudioEndpoint();
        long idle, total;
        bool cpuPrimed, routePrimed;
        uint lastRoute, lastAlternate;
        string lastLink = "";
        string lastInterfaceId;
        NetCounts previousNet;
        double lastNetTime, lastAppTime;
        Dictionary<int, TimeSpan> previousApps = new Dictionary<int, TimeSpan>();

        public void Dispose()
        {
            audio.Dispose();
            cores.Dispose();
        }

        public void Take(Sample sample)
        {
            uint primary = BestRoute(Cloudflare);
            uint alternate = BestRoute(Google);
            IPAddress gateway = ReadNetwork(sample, primary != 0 ? primary : alternate);
            sample.SplitRoute = primary != 0 && alternate != 0 && primary != alternate;
            sample.RouteChanged = routePrimed &&
                (primary != lastRoute || alternate != lastAlternate || lastLink != sample.Link);
            routePrimed = true;
            lastRoute = primary;
            lastAlternate = alternate;
            lastLink = sample.Link;

            // Run the small ICMP probes together while collecting Windows counters.
            var routerTask = Task.Run(() => PingOnce(gateway));
            var firstTask = Task.Run(() => PingOnce(Cloudflare));
            var secondTask = Task.Run(() => PingOnce(Google));

            ReadSystem(sample);
            sample.Core = cores.Busiest();
            sample.Audio = audio.Read();
            sample.Apps = ReadApps(sample.Elapsed);
            Task.WaitAll(routerTask, firstTask, secondTask);
            sample.Router = routerTask.Result;
            sample.Cloudflare = firstTask.Result;
            sample.Google = secondTask.Result;
        }

        static Probe PingOnce(IPAddress address)
        {
            if (address == null) return new Probe();
            try
            {
                using (var ping = new Ping())
                {
                    var reply = ping.Send(address, 800, new byte[16]);
                    if (reply != null && reply.Status == IPStatus.Success)
                        return new Probe { State = ProbeState.Reply, Milliseconds = reply.RoundtripTime, Result = "Success" };
                    return new Probe { State = ProbeState.NoReply, Result = reply == null ? "NoReply" : reply.Status.ToString() };
                }
            }
            catch (PingException e)
            {
                return new Probe { Result = e.InnerException is System.Net.Sockets.SocketException socket
                    ? socket.SocketErrorCode.ToString() : "PingError" };
            }
            catch (Exception) { return new Probe { Result = "Unavailable" }; }
        }

        static uint BestRoute(IPAddress ip)
        {
            uint index;
            return Native.GetBestInterface(BitConverter.ToUInt32(ip.GetAddressBytes(), 0), out index) == 0
                ? index : 0;
        }

        sealed class NetCounts
        {
            public long Rx, Tx, Errors, Discards;
        }

        IPAddress ReadNetwork(Sample s, uint route)
        {
            string interfaceId = null;
            NetCounts current = null;
            IPAddress gateway = null;
            try
            {
                if (route != 0)
                {
                    foreach (var adapter in NetworkInterface.GetAllNetworkInterfaces())
                    {
                        IPInterfaceProperties properties;
                        try
                        {
                            properties = adapter.GetIPProperties();
                            if (properties.GetIPv4Properties().Index != route) continue;
                        }
                        catch (Exception) { continue; }

                        interfaceId = adapter.Id;
                        var type = adapter.NetworkInterfaceType;
                        string linkType;
                        switch (type)
                        {
                            case NetworkInterfaceType.Wireless80211: linkType = "Wi-Fi"; break;
                            case NetworkInterfaceType.Ethernet:
                            case NetworkInterfaceType.GigabitEthernet:
                            case NetworkInterfaceType.FastEthernetFx:
                            case NetworkInterfaceType.FastEthernetT: linkType = "Ethernet-type"; break;
                            case NetworkInterfaceType.Ppp:
                            case NetworkInterfaceType.Tunnel: linkType = "Tunnel/PPP"; break;
                            default: linkType = "Other adapter"; break;
                        }
                        s.Link = linkType + "/" + adapter.OperationalStatus;
                        gateway = properties.GatewayAddresses.Select(g => g.Address)
                            .FirstOrDefault(ip => ip.AddressFamily == System.Net.Sockets.AddressFamily.InterNetwork
                                && !ip.Equals(IPAddress.Any));
                        var stats = adapter.GetIPStatistics();
                        current = new NetCounts
                        {
                            Rx = stats.BytesReceived, Tx = stats.BytesSent,
                            Errors = stats.IncomingPacketsWithErrors + stats.OutgoingPacketsWithErrors,
                            Discards = stats.IncomingPacketsDiscarded + stats.OutgoingPacketsDiscarded
                        };
                        break;
                    }
                }
                else s.Link = "No IPv4 route";
            }
            catch (Exception) { /* Continue with probes and the other Windows counters. */ }

            double interval = s.Elapsed - lastNetTime;
            if (current != null && previousNet != null && interfaceId == lastInterfaceId && interval > 0)
            {
                if (current.Rx >= previousNet.Rx) s.Down = (current.Rx - previousNet.Rx) * 8.0 / interval / 1000000;
                if (current.Tx >= previousNet.Tx) s.Up = (current.Tx - previousNet.Tx) * 8.0 / interval / 1000000;
                if (current.Errors >= previousNet.Errors) s.Errors = current.Errors - previousNet.Errors;
                if (current.Discards >= previousNet.Discards) s.Discards = current.Discards - previousNet.Discards;
            }
            previousNet = current;
            lastNetTime = s.Elapsed;
            lastInterfaceId = interfaceId;
            return gateway;
        }

        void ReadSystem(Sample s)
        {
            Native.Memory memory = new Native.Memory { Length = (uint)Marshal.SizeOf(typeof(Native.Memory)) };
            if (Native.GlobalMemoryStatusEx(ref memory))
            {
                s.FreeMiB = (int)(memory.AvailablePhysical / 1048576);
                s.Memory = (int)memory.Load;
            }
            Native.FileTime idleTime, kernelTime, userTime;
            if (!Native.GetSystemTimes(out idleTime, out kernelTime, out userTime)) return;
            long currentIdle = idleTime.Ticks;
            long currentTotal = kernelTime.Ticks + userTime.Ticks;
            if (cpuPrimed && currentTotal > total)
                s.Cpu = Math.Max(0, Math.Min(100, 100.0 - (currentIdle - idle) * 100.0 / (currentTotal - total)));
            cpuPrimed = true;
            idle = currentIdle;
            total = currentTotal;
        }

        string ReadApps(double elapsed)
        {
            var current = new Dictionary<int, TimeSpan>();
            var loads = new SortedDictionary<string, double>(StringComparer.OrdinalIgnoreCase);
            double interval = elapsed - lastAppTime;
            foreach (var process in Process.GetProcesses())
            {
                using (process)
                {
                    try
                    {
                        string name = process.ProcessName.ToLowerInvariant();
                        if (!TrackedApps.Contains(name)) continue;
                        if (!loads.ContainsKey(name)) loads[name] = -1;
                        var cpuTime = process.TotalProcessorTime;
                        current[process.Id] = cpuTime;
                        TimeSpan prior;
                        if (interval > 0 && previousApps.TryGetValue(process.Id, out prior) && cpuTime >= prior)
                            loads[name] = Math.Max(loads[name], 0) +
                                (cpuTime - prior).TotalSeconds / interval / Environment.ProcessorCount * 100;
                    }
                    catch (Exception) { /* Processes can exit or deny CPU reads while being sampled. */ }
                }
            }
            previousApps = current;
            lastAppTime = elapsed;
            return string.Join(" ", loads.Select(p => p.Key + (p.Value < 0 ? "(CPU n/a)" :
                "=" + p.Value.ToString("0.0", System.Globalization.CultureInfo.InvariantCulture) + "%")));
        }
    }

    // Use English PDH paths so the optional per-core reading also works on localized Windows.
    sealed class Counters : IDisposable
    {
        readonly IntPtr query;
        readonly List<IntPtr> cores = new List<IntPtr>();
        bool primed;

        public Counters()
        {
            try
            {
                if (Native.PdhOpenQuery(null, IntPtr.Zero, out query) != 0) return;
                for (int i = 0; i < Environment.ProcessorCount; i++)
                {
                    IntPtr counter;
                    string path = "\\Processor(" + i + ")\\% Processor Time";
                    if (Native.PdhAddEnglishCounter(query, path, IntPtr.Zero, out counter) == 0) cores.Add(counter);
                }
            }
            catch (Exception) { /* Optional counters may be disabled by Windows. */ }
        }

        public double? Busiest()
        {
            if (query == IntPtr.Zero || cores.Count == 0 || Native.PdhCollectQueryData(query) != 0) return null;
            if (!primed)
            {
                primed = true;
                return null;
            }
            double? max = null;
            foreach (var counter in cores)
            {
                Native.CounterValue value;
                if (Native.PdhGetFormattedCounterValue(counter, 0x200, IntPtr.Zero, out value) == 0 &&
                    value.Status <= 1 && value.Value >= 0 && value.Value <= 100)
                    max = Math.Max(max ?? 0, value.Value);
            }
            return max;
        }

        public void Dispose()
        {
            if (query != IntPtr.Zero) Native.PdhCloseQuery(query);
        }
    }

    sealed class AudioEndpoint : IDisposable
    {
        IMMDeviceEnumerator enumerator;
        string last;
        bool primed;

        public AudioState Read()
        {
            IMMDevice device = null;
            try
            {
                if (enumerator == null)
                    enumerator = (IMMDeviceEnumerator)Activator.CreateInstance(
                        Type.GetTypeFromCLSID(new Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")));
                int result = enumerator.GetDefaultAudioEndpoint(0, 1, out device); // render, multimedia
                if (result == unchecked((int)0x80070490))
                {
                    primed = true;
                    last = null;
                    return AudioState.Missing;
                }
                if (result != 0 || device == null) return AudioState.Unavailable;
                string id;
                if (device.GetId(out id) != 0 || string.IsNullOrEmpty(id)) return AudioState.Unavailable;
                bool changed = primed && id != last;
                primed = true;
                last = id; // IDs are used only for comparison and never written to the report.
                return changed ? AudioState.Changed : AudioState.Present;
            }
            catch (Exception) { return AudioState.Unavailable; }
            finally { if (device != null) Marshal.ReleaseComObject(device); }
        }

        public void Dispose()
        {
            if (enumerator != null) Marshal.ReleaseComObject(enumerator);
        }

        [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IMMDeviceEnumerator
        {
            [PreserveSig] int EnumAudioEndpoints(int flow, uint stateMask, out IntPtr collection);
            [PreserveSig] int GetDefaultAudioEndpoint(int flow, int role, out IMMDevice endpoint);
        }

        [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IMMDevice
        {
            [PreserveSig] int Activate(ref Guid iid, uint clsCtx, IntPtr parameters, out IntPtr unknown);
            [PreserveSig] int OpenPropertyStore(uint access, out IntPtr properties);
            [PreserveSig] int GetId([MarshalAs(UnmanagedType.LPWStr)] out string id);
        }
    }

    static class Native
    {
        [StructLayout(LayoutKind.Sequential)]
        public struct FileTime
        {
            public uint Low, High;
            public long Ticks { get { return ((long)High << 32) | Low; } }
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct Memory
        {
            public uint Length, Load;
            public ulong TotalPhysical, AvailablePhysical, TotalPageFile, AvailablePageFile,
                TotalVirtual, AvailableVirtual, AvailableExtendedVirtual;
        }

        [StructLayout(LayoutKind.Explicit)]
        public struct CounterValue
        {
            [FieldOffset(0)] public uint Status;
            [FieldOffset(8)] public double Value;
        }

        [DllImport("kernel32.dll")] public static extern bool GetSystemTimes(out FileTime idle, out FileTime kernel, out FileTime user);
        [DllImport("kernel32.dll")] public static extern bool GlobalMemoryStatusEx(ref Memory buffer);
        [DllImport("iphlpapi.dll")] public static extern uint GetBestInterface(uint address, out uint index);
        [DllImport("pdh.dll", CharSet = CharSet.Unicode, ExactSpelling = true, EntryPoint = "PdhOpenQueryW")]
        public static extern uint PdhOpenQuery(string source, IntPtr data, out IntPtr query);
        [DllImport("pdh.dll", CharSet = CharSet.Unicode, ExactSpelling = true, EntryPoint = "PdhAddEnglishCounterW")]
        public static extern uint PdhAddEnglishCounter(IntPtr query, string path, IntPtr data, out IntPtr counter);
        [DllImport("pdh.dll")] public static extern uint PdhCollectQueryData(IntPtr query);
        [DllImport("pdh.dll")] public static extern uint PdhGetFormattedCounterValue(IntPtr counter, uint format,
            IntPtr counterType, out CounterValue value);
        [DllImport("pdh.dll")] public static extern uint PdhCloseQuery(IntPtr query);
    }
}
