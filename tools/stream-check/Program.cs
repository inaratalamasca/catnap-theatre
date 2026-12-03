using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: AssemblyTitle("Catnap Radio Stream Check")]
[assembly: AssemblyDescription("Catnap Radio Windows stream audio diagnostic")]
[assembly: AssemblyProduct("Catnap Radio Stream Check")]
[assembly: AssemblyVersion(StreamCheck.Program.Version)]
[assembly: AssemblyFileVersion(StreamCheck.Program.Version)]
[assembly: InternalsVisibleTo("ReportSmoke")]

namespace StreamCheck
{
    static class Program
    {
        // Change summary 1.2.0: optional report submission and a Catnap receipt code.
        public const string Version = "1.2.0";

        [STAThread]
        static void Main()
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new MainWindow());
        }

        public static string WindowsInfo()
        {
            try
            {
                using (var key = Registry.LocalMachine.OpenSubKey(@"SOFTWARE\Microsoft\Windows NT\CurrentVersion"))
                {
                    int build;
                    if (key != null && int.TryParse(Convert.ToString(key.GetValue("CurrentBuildNumber")), out build))
                    {
                        string family = build >= 22000 ? "Windows 11" : build >= 10240 ? "Windows 10" : "Windows";
                        var release = Convert.ToString(key.GetValue("DisplayVersion"));
                        return family + (string.IsNullOrWhiteSpace(release) ? "" : " " + release) + " (build " +
                            build + "." + Convert.ToString(key.GetValue("UBR", 0)) + ") | " +
                            Environment.ProcessorCount + " logical CPUs";
                    }
                }
            }
            catch (Exception) { }
            return "Windows build unavailable | " + Environment.ProcessorCount + " logical CPUs";
        }
    }

    sealed class MainWindow : Form
    {
        internal static readonly Color Midnight = Color.FromArgb(18, 13, 31);
        internal static readonly Color PanelFill = Color.FromArgb(35, 25, 54);
        internal static readonly Color Ink = Color.FromArgb(246, 238, 255);
        internal static readonly Color Muted = Color.FromArgb(193, 178, 214);
        internal static readonly Color Lavender = Color.FromArgb(213, 177, 255);
        internal static readonly Color Mint = Color.FromArgb(96, 236, 201);
        internal static readonly Color Amber = Color.FromArgb(255, 202, 115);
        internal static readonly Color Rose = Color.FromArgb(255, 131, 168);

        readonly StreamCapture capture = new StreamCapture();
        readonly ServiceChecks services = new ServiceChecks();
        readonly List<Mark> marks = new List<Mark>();
        readonly Timer timer = new Timer { Interval = 400 };
        readonly Label clock, headline, hint, feedback;
        readonly SignalCard router, internet, discord;
        readonly MeterCard cpu, memory;
        readonly Button local, listener, send, save;
        string pendingUpload;
        readonly PictureBox logo;

        public MainWindow(bool preview = false)
        {
            Text = "Stream Check · Catnap Radio";
            AutoScaleDimensions = new SizeF(96, 96);
            AutoScaleMode = AutoScaleMode.Dpi;
            ClientSize = new Size(708, 533);
            MinimumSize = new Size(490, 380);
            MaximizeBox = false;
            AutoScroll = true;
            AutoScrollMinSize = ClientSize;
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = Midnight;
            ForeColor = Ink;
            KeyPreview = true;
            using (var icon = Icon.ExtractAssociatedIcon(typeof(Program).Assembly.Location))
                if (icon != null) Icon = (Icon)icon.Clone();

            logo = new PictureBox { SizeMode = PictureBoxSizeMode.Zoom, Bounds = new Rectangle(20, 16, 72, 72) };
            using (var stream = typeof(Program).Assembly.GetManifestResourceStream("CatnapRadio.Mark.png"))
            using (var image = Image.FromStream(stream)) logo.Image = new Bitmap(image);
            Controls.Add(logo);
            Controls.Add(LabelAt("CATNAP RADIO", 101, 22, 230, 20, 9, Lavender, true));
            Controls.Add(LabelAt("Stream Check", 98, 40, 350, 44, 25, Ink, true));
            clock = LabelAt("Checking…", 514, 42, 168, 26, 10, Muted, false);
            clock.TextAlign = ContentAlignment.MiddleRight;
            Controls.Add(clock);

            var banner = new Card { Bounds = new Rectangle(24, 101, 660, 94), Gradient = true };
            headline = LabelAt("Checking your stream", 19, 10, 621, 40, 21, Ink, true);
            hint = LabelAt("Go ahead and stream as usual.", 21, 51, 618, 27, 11, Muted, false);
            banner.Controls.Add(headline);
            banner.Controls.Add(hint);
            Controls.Add(banner);

            router = new SignalCard("Router", 24);
            internet = new SignalCard("Internet", 248);
            discord = new SignalCard("Discord", 472);
            Controls.AddRange(new Control[] { router, internet, discord });

            cpu = new MeterCard("CPU", 24);
            memory = new MeterCard("Memory", 360);
            Controls.AddRange(new Control[] { cpu, memory });

            local = Action("I heard a glitch", 24, 390, 324, PanelFill, Ink);
            listener = Action("A listener heard a glitch", 360, 390, 324, PanelFill, Ink);
            send = Action("Send report", 24, 454, 186, Lavender, Midnight);
            save = Action("Save a copy", 222, 454, 138, PanelFill, Ink);
            feedback = LabelAt("0 glitches marked", 374, 453, 307, 48, 10, Muted, false);
            var privacy = LabelAt("Sent reports go to Catnap support and are kept for 14 days.", 24, 504, 655, 21, 9, Muted, false);
            Controls.AddRange(new Control[] { local, listener, send, save, feedback, privacy });

            local.Click += (sender, args) => AddMark("Host heard the glitch");
            listener.Click += (sender, args) => AddMark("Listener reported a glitch");
            send.Click += async (sender, args) => await SendReportAsync();
            save.Click += (sender, args) => SaveReport();
            KeyDown += (sender, args) =>
            {
                if (args.KeyCode == Keys.F8 && local.Enabled) local.PerformClick();
                if (args.KeyCode == Keys.F9 && listener.Enabled) listener.PerformClick();
            };
            timer.Tick += (sender, args) => UpdateReadings();
            if (!preview) Shown += (sender, args) =>
            {
                capture.Start();
                services.Start();
                timer.Start();
                ActiveControl = null;
            };
            FormClosed += (sender, args) =>
            {
                capture.Stop();
                services.Stop();
                timer.Dispose();
                logo.Image.Dispose();
            };
        }

        static Label LabelAt(string text, int x, int y, int width, int height, float size, Color color, bool bold)
        {
            return new Label
            {
                Text = text, Bounds = new Rectangle(x, y, width, height), ForeColor = color,
                BackColor = Color.Transparent, UseMnemonic = false, TextAlign = ContentAlignment.MiddleLeft,
                Font = new Font("Segoe UI", size, bold ? FontStyle.Bold : FontStyle.Regular)
            };
        }

        static Button Action(string text, int x, int y, int width, Color background, Color foreground)
        {
            var button = new Button
            {
                Text = text, Bounds = new Rectangle(x, y, width, 47), BackColor = background, ForeColor = foreground,
                FlatStyle = FlatStyle.Flat, Font = new Font("Segoe UI", 11, FontStyle.Bold),
                UseVisualStyleBackColor = false, Cursor = Cursors.Hand
            };
            button.FlatAppearance.BorderColor = background == Lavender ? Lavender : Color.FromArgb(83, 62, 117);
            return button;
        }

        void UpdateReadings()
        {
            var elapsed = capture.Clock.Elapsed;
            Present(DashboardState.Read(capture.Recent(), services.Latest(), elapsed.TotalSeconds), elapsed);
            if (elapsed < StreamCapture.Limit) return;
            timer.Stop();
            services.Stop();
            local.Enabled = listener.Enabled = false;
            clock.Text = "Check finished";
            hint.Text = "Send your report to Catnap.";
        }

        internal void Present(DashboardState state, TimeSpan elapsed)
        {
            headline.Text = state.Headline;
            hint.Text = state.Hint;
            clock.Text = "Running  ·  " + (int)elapsed.TotalMinutes + ":" + elapsed.Seconds.ToString("00");
            router.UpdateLight(state.Router);
            internet.UpdateLight(state.Internet);
            discord.UpdateLight(state.Discord);
            cpu.SetValue(state.Cpu, Mint);
            memory.SetValue(state.Memory, Lavender);
        }

        internal void AddMark(string who)
        {
            pendingUpload = null;
            marks.Add(new Mark { Time = DateTimeOffset.Now, Elapsed = capture.Clock.Elapsed.TotalSeconds, Who = who });
            feedback.Text = marks.Count == 1 ? "1 marked. Click Send report." : marks.Count + " marked. Click Send report.";
        }

        async Task SendReportAsync()
        {
            send.Enabled = false;
            feedback.Text = "Sending report…";
            try
            {
                string body = pendingUpload;
                if (body == null)
                {
                    var samples = capture.Snapshot();
                    var markers = marks.ToArray();
                    var siteChecks = services.Snapshot();
                    var saved = DateTimeOffset.Now;
                    body = await Task.Run(() => ReportSubmission.Build(capture.Started, saved, samples, markers,
                        siteChecks, Program.WindowsInfo()));
                    if (markers.Length == marks.Count) pendingUpload = body;
                }
                string code = await ReportSubmission.SendAsync(body);
                if (pendingUpload == body) pendingUpload = null;
                if (!IsDisposed) feedback.Text = "Sent to Catnap. Code: " + code;
            }
            catch (Exception)
            {
                if (!IsDisposed) feedback.Text = "Couldn't send. Try again or save a copy.";
            }
            finally { if (!IsDisposed) send.Enabled = true; }
        }

        void SaveReport()
        {
            string path;
            try
            {
                DateTimeOffset end = DateTimeOffset.Now;
                path = Report.Save(Report.Build(capture.Started, end, capture.Snapshot(), marks.ToArray(),
                    Program.WindowsInfo(), Program.Version, services.Snapshot()), end);
            }
            catch (Exception)
            {
                feedback.Text = "Couldn't save. Try again.";
                return;
            }
            feedback.Text = "Copy saved to your computer.";
            try
            {
                Process.Start(new ProcessStartInfo
                {
                    FileName = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows), "explorer.exe"),
                    Arguments = "/select,\"" + path + "\"",
                    UseShellExecute = true
                });
            }
            catch (Exception)
            {
                MessageBox.Show(this, path, "Saved report location", MessageBoxButtons.OK, MessageBoxIcon.Information);
            }
        }

        class Card : Panel
        {
            public bool Gradient;
            public Card() { DoubleBuffered = true; BackColor = PanelFill; }

            protected override void OnPaintBackground(PaintEventArgs e)
            {
                e.Graphics.Clear(Midnight);
                e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
                using (var path = new GraphicsPath())
                {
                    var bounds = new Rectangle(0, 0, Width - 1, Height - 1);
                    int arc = Math.Max(2, (int)(16 * e.Graphics.DpiX / 96));
                    path.AddArc(bounds.Left, bounds.Top, arc, arc, 180, 90);
                    path.AddArc(bounds.Right - arc, bounds.Top, arc, arc, 270, 90);
                    path.AddArc(bounds.Right - arc, bounds.Bottom - arc, arc, arc, 0, 90);
                    path.AddArc(bounds.Left, bounds.Bottom - arc, arc, arc, 90, 90);
                    path.CloseFigure();
                    using (var fill = new LinearGradientBrush(bounds, Gradient ? Color.FromArgb(57, 37, 90) : PanelFill,
                        Gradient ? Color.FromArgb(31, 25, 64) : PanelFill, 12f))
                    using (var border = new Pen(Color.FromArgb(76, 57, 111)))
                    {
                        e.Graphics.FillPath(fill, path);
                        e.Graphics.DrawPath(border, path);
                    }
                }
            }
        }

        sealed class SignalCard : Card
        {
            readonly Label light, value;
            public SignalCard(string title, int x)
            {
                Bounds = new Rectangle(x, 207, 212, 73);
                light = LabelAt("●", 13, 16, 24, 24, 13, Muted, false);
                value = LabelAt("Checking…", 42, 34, 160, 26, 11, Muted, false);
                Controls.AddRange(new Control[] { light, LabelAt(title, 42, 10, 156, 24, 11, Ink, true), value });
            }

            public void UpdateLight(Light reading)
            {
                Color color;
                switch (reading.Signal)
                {
                    case Signal.Good: color = Mint; break;
                    case Signal.Caution: color = Amber; break;
                    case Signal.Bad: color = Rose; break;
                    default: color = Muted; break;
                }
                light.ForeColor = value.ForeColor = color;
                value.Text = reading.Text;
            }
        }

        sealed class MeterCard : Card
        {
            readonly Label value;
            readonly Panel track, fill;
            public MeterCard(string name, int x)
            {
                Bounds = new Rectangle(x, 292, 324, 74);
                Controls.Add(LabelAt(name, 14, 9, 148, 29, 11, Ink, true));
                value = LabelAt("—", 194, 8, 114, 30, 14, Ink, true);
                value.TextAlign = ContentAlignment.MiddleRight;
                Controls.Add(value);
                track = new Panel { Bounds = new Rectangle(15, 47, 294, 9), BackColor = Midnight };
                fill = new Panel { Dock = DockStyle.Left, Width = 0, BackColor = Mint };
                track.Controls.Add(fill);
                Controls.Add(track);
            }

            public void SetValue(double? percent, Color normal)
            {
                value.Text = percent.HasValue ? percent.Value.ToString("0") + "%" : "—";
                fill.BackColor = percent >= 90 ? Rose : percent >= 75 ? Amber : normal;
                fill.Width = (int)(track.ClientSize.Width * (percent ?? 0) / 100);
                value.ForeColor = percent >= 75 ? fill.BackColor : Ink;
            }
        }
    }
}
