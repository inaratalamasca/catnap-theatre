using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: AssemblyTitle("Stream Check")]
[assembly: AssemblyDescription("Windows stream audio diagnostic")]
[assembly: AssemblyProduct("Stream Check")]
[assembly: AssemblyVersion(StreamCheck.Program.Version)]
[assembly: AssemblyFileVersion(StreamCheck.Program.Version)]

namespace StreamCheck
{
    static class Program
    {
        // Change summary 1.0.0: Windows sampling, local/listener markers and a shareable report.
        public const string Version = "1.0.0";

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
                        var release = Convert.ToString(key.GetValue("DisplayVersion"));
                        string family = build >= 22000 ? "Windows 11" : build >= 10240 ? "Windows 10" : "Windows";
                        return family + (string.IsNullOrWhiteSpace(release) ? "" : " " + release) + " (build " +
                            build + "." + Convert.ToString(key.GetValue("UBR", 0)) + ") | " +
                            Environment.ProcessorCount + " logical CPUs";
                    }
                }
            }
            catch (Exception) { }
            return "Windows build details unavailable | " + Environment.ProcessorCount + " logical CPUs";
        }
    }

    sealed class MainWindow : Form
    {
        static readonly Color Dark = Color.FromArgb(17, 38, 47);
        static readonly Color Ink = Color.FromArgb(23, 41, 47);
        static readonly Color Slate = Color.FromArgb(78, 100, 107);
        static readonly Color Teal = Color.FromArgb(5, 105, 91);
        static readonly Color Mist = Color.FromArgb(226, 242, 238);

        readonly StreamCapture capture = new StreamCapture();
        readonly List<Mark> marks = new List<Mark>();
        readonly Timer timer = new Timer { Interval = 400 };
        readonly Label status, instructions, feedback;
        readonly Button local, listener, finish;
        string path;
        bool started;

        public MainWindow()
        {
            Text = "Stream Check";
            ClientSize = new Size(508, 370);
            MinimumSize = new Size(430, 410);
            AutoScaleMode = AutoScaleMode.Dpi;
            AutoScaleDimensions = new SizeF(96, 96);
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = Color.White;
            ForeColor = Ink;
            Font = new Font("Segoe UI", 11);
            KeyPreview = true;
            using (var executableIcon = Icon.ExtractAssociatedIcon(Application.ExecutablePath))
                if (executableIcon != null) Icon = (Icon)executableIcon.Clone();

            var header = new TableLayoutPanel
            {
                Dock = DockStyle.Top, Height = 100, BackColor = Dark, ColumnCount = 1, RowCount = 2,
                Padding = new Padding(22, 13, 22, 13)
            };
            header.RowStyles.Add(new RowStyle(SizeType.Absolute, 43));
            header.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
            header.Controls.Add(MakeLabel("Stream Check", 23, Color.White, FontStyle.Bold), 0, 0);
            status = MakeLabel("Starting the check...", 10, Color.FromArgb(174, 232, 220), FontStyle.Regular);
            header.Controls.Add(status, 0, 1);

            var body = new TableLayoutPanel
            {
                Dock = DockStyle.Fill, Padding = new Padding(22, 13, 22, 15), ColumnCount = 1, RowCount = 5
            };
            body.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
            body.RowStyles.Add(new RowStyle(SizeType.Absolute, 52));
            body.RowStyles.Add(new RowStyle(SizeType.Absolute, 52));
            body.RowStyles.Add(new RowStyle(SizeType.Absolute, 36));
            body.RowStyles.Add(new RowStyle(SizeType.Absolute, 50));

            instructions = MakeLabel("Stream as usual. If the sound cuts out or changes speed, click the matching button.",
                11, Ink, FontStyle.Regular);
            instructions.AccessibleName = "Instructions";
            body.Controls.Add(instructions, 0, 0);

            local = MakeButton("I heard a glitch  (F8)", Mist, Ink);
            listener = MakeButton("A listener heard a glitch  (F9)", Mist, Ink);
            feedback = MakeLabel("Glitches marked: 0", 10, Slate, FontStyle.Regular);
            finish = MakeButton("Finish and save report", Teal, Color.White);
            body.Controls.Add(local, 0, 1);
            body.Controls.Add(listener, 0, 2);
            body.Controls.Add(feedback, 0, 3);
            body.Controls.Add(finish, 0, 4);

            KeyDown += (sender, args) =>
            {
                if (args.KeyCode == Keys.F8 && local.Enabled) local.PerformClick();
                if (args.KeyCode == Keys.F9 && listener.Enabled) listener.PerformClick();
            };
            local.Click += (sender, args) => AddMark("Host heard the glitch");
            listener.Click += (sender, args) => AddMark("Listener reported a glitch");
            finish.Click += (sender, args) => { if (path == null) Finish(); else ShowFile(); };
            timer.Tick += (sender, args) => RefreshStatus();
            Controls.Add(body);
            Controls.Add(header);
            Shown += (sender, args) =>
            {
                try
                {
                    capture.Start();
                    started = true;
                    timer.Start();
                    ActiveControl = null;
                    RefreshStatus();
                }
                catch (Exception)
                {
                    status.Text = "Windows could not start monitoring.";
                    local.Enabled = listener.Enabled = false;
                }
            };
            FormClosing += (sender, args) =>
            {
                if (started && path == null && args.CloseReason == CloseReason.UserClosing)
                    args.Cancel = !Finish();
            };
            FormClosed += (sender, args) => { capture.Stop(); timer.Dispose(); };
        }

        static Label MakeLabel(string text, int fontSize, Color color, FontStyle style)
        {
            return new Label
            {
                Text = text, Dock = DockStyle.Fill, ForeColor = color,
                Font = new Font("Segoe UI", fontSize, style), TextAlign = ContentAlignment.MiddleLeft,
                Margin = Padding.Empty, AutoEllipsis = false, UseMnemonic = false
            };
        }

        static Button MakeButton(string text, Color background, Color foreground)
        {
            var button = new Button
            {
                Text = text, Dock = DockStyle.Fill, Margin = new Padding(0, 3, 0, 3),
                BackColor = background, ForeColor = foreground, FlatStyle = FlatStyle.Flat,
                Font = new Font("Segoe UI", 11, FontStyle.Bold), UseVisualStyleBackColor = false
            };
            button.FlatAppearance.BorderSize = 0;
            return button;
        }

        void AddMark(string who)
        {
            var mark = new Mark { Time = DateTimeOffset.Now, Elapsed = capture.Clock.Elapsed.TotalSeconds, Who = who };
            marks.Add(mark);
            feedback.Text = mark.Time.ToString("HH:mm:ss") + " marked  |  " + marks.Count + " total";
        }

        void RefreshStatus()
        {
            if (capture.Clock.Elapsed >= StreamCapture.Limit)
            {
                Finish();
                return;
            }
            TimeSpan elapsed = capture.Clock.Elapsed;
            status.Text = (capture.Count == 0 ? "Starting the check" : "Checking in the background") +
                "  |  " + (int)elapsed.TotalMinutes + ":" + elapsed.Seconds.ToString("00");
        }

        bool Finish()
        {
            timer.Stop();
            try
            {
                var snapshot = capture.Snapshot();
                DateTimeOffset end = DateTimeOffset.Now;
                path = Report.Save(Report.Build(capture.Started, end, snapshot, marks.ToArray(),
                    Program.WindowsInfo(), Program.Version), end);
            }
            catch (Exception)
            {
                status.Text = "Windows could not save the report.";
                feedback.Text = "Click Finish and save report to try again.";
                return false;
            }

            capture.Stop();
            status.Text = "Report saved";
            instructions.Text = "Send the highlighted text file back to the person helping you.";
            feedback.Text = "Glitches marked: " + marks.Count;
            local.Enabled = listener.Enabled = false;
            finish.Text = "Show saved report";
            ShowFile();
            return true;
        }

        void ShowFile()
        {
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
    }
}
