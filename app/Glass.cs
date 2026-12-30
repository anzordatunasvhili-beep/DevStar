using System.Runtime.InteropServices;

namespace DevStar;

/// <summary>
/// Holds the interface. Windows blends it with the pages under it, so where the interface is
/// see-through (round corners, shadows) the page shows.
/// </summary>
internal sealed partial class Glass : Control
{
    protected override CreateParams CreateParams
    {
        get
        {
            var p = base.CreateParams;
            p.ExStyle |= 0x80000 /* WS_EX_LAYERED */;
            return p;
        }
    }

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        Fill();
    }

    protected override void OnSizeChanged(EventArgs e)
    {
        base.OnSizeChanged(e);
        if (IsHandleCreated) Fill();
    }

    /// <summary>
    /// The holder's own picture: 1/255 of black, which nobody sees. With nothing at all,
    /// Windows would let every click through to the page under the interface.
    /// </summary>
    private unsafe void Fill()
    {
        if (Width < 1 || Height < 1) return;
        var head = new BitmapInfo { Size = 40, Width = Width, Height = -Height, Planes = 1, Bits = 32 };
        var canvas = CreateCompatibleDC(0);
        var bitmap = CreateDIBSection(canvas, head, 0, out var pixels, 0, 0);
        if (bitmap != 0)
        {
            new Span<uint>((void*)pixels, Width * Height).Fill(0x01000000);
            var old = SelectObject(canvas, bitmap);
            UpdateLayeredWindow(Handle, 0, 0, new Pair { X = Width, Y = Height }, canvas, default, 0, new Blend { Alpha = 255, Format = 1 }, 2 /* ULW_ALPHA */);
            SelectObject(canvas, old);
            DeleteObject(bitmap);
        }
        DeleteDC(canvas);
    }

    private struct Pair { public int X, Y; }
    private struct Blend { public byte Op, Flags, Alpha, Format; }
    private struct BitmapInfo { public int Size, Width, Height; public short Planes, Bits; public int Compression, ImageSize, X, Y, Used, Important, Colors; }

    [LibraryImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static partial bool UpdateLayeredWindow(nint hwnd, nint screen, nint at, in Pair size, nint from, in Pair start, uint key, in Blend blend, uint flags);
    [LibraryImport("gdi32.dll")]
    private static partial nint CreateCompatibleDC(nint dc);
    [LibraryImport("gdi32.dll")]
    private static partial nint CreateDIBSection(nint dc, in BitmapInfo info, uint usage, out nint pixels, nint section, uint offset);
    [LibraryImport("gdi32.dll")]
    private static partial nint SelectObject(nint dc, nint o);
    [LibraryImport("gdi32.dll")]
    private static partial int DeleteObject(nint o);
    [LibraryImport("gdi32.dll")]
    private static partial int DeleteDC(nint dc);
}
