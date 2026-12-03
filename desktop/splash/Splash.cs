// The window shown while Photo Studio.exe unpacks a new version (the first start of each version). It looks
// exactly like the app's own start-up window (desktop/splash.ts), so from double-click to the studio it is
// one window: when the app's window appears in the same place, this one closes.
//
// Built on Windows with the C# compiler that comes with Windows (.NET Framework 4), so it needs nothing
// installed: csc /target:winexe /win32icon:icon.ico /out:splash.exe Splash.cs
// (C# 5: no string interpolation or expression-bodied members.)
//
// Arguments: <version> [<launcher process id>]
using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Text;
using System.Runtime.InteropServices;
using System.Windows.Forms;

class Splash : Form
{
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();

    // The same colours as the app (web/src/styles.css) and its start-up window.
    static readonly Color Surround = Color.FromArgb(0x26, 0x26, 0x26);
    static readonly Color Hairline = Color.FromArgb(0x47, 0x47, 0x47);
    static readonly Color Text1 = Color.FromArgb(0xed, 0xed, 0xed);
    static readonly Color Text2 = Color.FromArgb(0xa3, 0xa3, 0xa3);
    static readonly Color Faint = Color.FromArgb(0x80, 0x80, 0x80);
    static readonly Color Version = Color.FromArgb(0x93, 0x93, 0x93);
    static readonly Color ActiveRing = Color.FromArgb(0x2e, 0x52, 0x4d);
    static readonly Color Track = Color.FromArgb(0x3c, 0x3c, 0x3c);
    static readonly Color Accent = Color.FromArgb(0x3f, 0xb8, 0xa9);
    static readonly Color Ring = Color.FromArgb(0x3e, 0x3e, 0x3e);

    // The steps that follow, as the app's start-up window lists them.
    static readonly string[] Next = {
        "Starting the database",
        "Starting Photo Studio (and updating its database if needed)",
        "Starting the image worker",
        "Opening the Photo Studio window",
    };

    readonly string version;
    readonly int launcher;
    readonly float k;
    readonly DateTime started = DateTime.Now;
    DateTime? appSeen;
    float spin;
    readonly Timer timer = new Timer();

    Splash(string version, int launcher)
    {
        this.version = version;
        this.launcher = launcher;
        using (var g = CreateGraphics()) k = g.DpiX / 96f;
        Text = "Photo Studio getting ready";
        FormBorderStyle = FormBorderStyle.None;
        StartPosition = FormStartPosition.CenterScreen;
        ClientSize = new Size(S(460), S(300));
        BackColor = Surround;
        DoubleBuffered = true;
        ShowInTaskbar = true;
        try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }
        timer.Interval = 30;
        timer.Tick += Tick;
        timer.Start();
        MouseDown += Drag;
    }

    int S(float v) { return (int)Math.Round(v * k); }
    float F(float v) { return v * k; }

    [DllImport("user32.dll")] static extern bool ReleaseCapture();
    [DllImport("user32.dll")] static extern IntPtr SendMessage(IntPtr h, int msg, int w, int l);
    void Drag(object s, MouseEventArgs e)
    {
        if (e.Button != MouseButtons.Left) return;
        ReleaseCapture();
        SendMessage(Handle, 0xA1, 2, 0); // move the window, like the app's draggable start-up window
    }

    int polls;
    void Tick(object s, EventArgs e)
    {
        spin = (spin + 13f) % 360f;
        Invalidate();
        if (++polls % 8 != 0) return;
        var now = DateTime.Now;
        // The app's own start-up window is up: hand over to it (a moment later, once it has drawn).
        if (appSeen == null && AppWindowShown()) appSeen = now;
        if (appSeen != null && (now - appSeen.Value).TotalMilliseconds > 500) Close();
        // Photo Studio.exe stopped without starting the app (it said why in a message of its own).
        if (appSeen == null && launcher > 0 && !Running(launcher) && (now - started).TotalSeconds > 5)
        {
            if (lostLauncher == null) lostLauncher = now;
            else if ((now - lostLauncher.Value).TotalSeconds > 30) Close();
        }
        if ((now - started).TotalMinutes > 10) Close();
    }
    DateTime? lostLauncher;

    static bool AppWindowShown()
    {
        foreach (var p in Process.GetProcessesByName("Photo Studio"))
        {
            try { if (p.MainWindowHandle != IntPtr.Zero) return true; } catch { }
            finally { p.Dispose(); }
        }
        return false;
    }

    static bool Running(int pid)
    {
        try { using (var p = Process.GetProcessById(pid)) return !p.HasExited; } catch { return false; }
    }

    static string Took(TimeSpan t)
    {
        var s = (int)t.TotalSeconds;
        return s < 60 ? s + "s" : (s / 60) + "m " + (s % 60).ToString("00") + "s";
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        var g = e.Graphics;
        g.SmoothingMode = SmoothingMode.AntiAlias;
        g.TextRenderingHint = TextRenderingHint.ClearTypeGridFit;
        var w = ClientSize.Width;
        var elapsed = DateTime.Now - started;

        using (var pen = new Pen(Hairline, 1)) g.DrawRectangle(pen, 0, 0, w - 1, ClientSize.Height - 1);

        using (var title = new Font("Segoe UI Semibold", F(17), GraphicsUnit.Pixel))
        using (var small = new Font("Segoe UI", F(12), GraphicsUnit.Pixel))
        using (var body = new Font("Segoe UI", F(13), GraphicsUnit.Pixel))
        using (var b1 = new SolidBrush(Text1))
        using (var b2 = new SolidBrush(Text2))
        using (var faint = new SolidBrush(Faint))
        {
            var right = new StringFormat { Alignment = StringAlignment.Far };
            g.DrawString("Photo Studio", title, b1, F(20), F(18));
            using (var vb = new SolidBrush(Version)) g.DrawString("v" + version, small, vb, F(438), F(23), right);

            // The bar: this step is the first of five, as the app's window counts them.
            var barY = F(57);
            using (var track = new SolidBrush(Track)) FillRound(g, track, F(22), barY, F(416), F(4));
            var within = Math.Min(0.9, elapsed.TotalSeconds / 60.0) / 5.0;
            using (var fill = new SolidBrush(Accent)) FillRound(g, fill, F(22), barY, (float)(F(416) * within), F(4));

            // Step 1, under way: a turning ring, the label, what it's doing, how long so far.
            var y = F(73);
            using (var ring = new Pen(ActiveRing, F(2))) g.DrawEllipse(ring, F(23), y + F(3), F(12), F(12));
            using (var arc = new Pen(Accent, F(2))) g.DrawArc(arc, F(23), y + F(3), F(12), F(12), spin, 90);
            g.DrawString("Getting Photo Studio ready", body, b1, F(46), y);
            g.DrawString(Took(elapsed), small, b2, F(438), y + F(1), right);
            var detail = elapsed.TotalSeconds < 75
                ? "Unpacking v" + version + ". Only the first time it starts; about a minute."
                : "Taking a little longer than usual: Windows checks new files the first time.";
            g.DrawString(detail, small, b2, F(46), y + F(19));

            // The steps that follow, waiting.
            y += F(19 + 17 + 7);
            foreach (var label in Next)
            {
                using (var ring = new Pen(Ring, F(2))) g.DrawEllipse(ring, F(23), y + F(3), F(12), F(12));
                g.DrawString(label, body, faint, F(46), y);
                y += F(19 + 7);
            }
        }
    }

    static void FillRound(Graphics g, Brush b, float x, float y, float w, float h)
    {
        if (w <= 0) return;
        var r = Math.Min(h, w);
        using (var path = new GraphicsPath())
        {
            path.AddArc(x, y, r, h, 90, 180);
            path.AddArc(x + w - r, y, r, h, 270, 180);
            path.CloseFigure();
            g.FillPath(b, path);
        }
    }

    [STAThread]
    static void Main(string[] args)
    {
        try { SetProcessDPIAware(); } catch { }
        Application.EnableVisualStyles();
        var version = args.Length > 0 ? args[0] : "";
        int pid = 0;
        if (args.Length > 1) int.TryParse(args[1], out pid);
        Application.Run(new Splash(version, pid));
    }
}
