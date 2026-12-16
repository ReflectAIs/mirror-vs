/**
 * Cross-platform OS-level Floating Overlay & Hard-Stop HUD ("Control Device" mode).
 *
 * Features across macOS, Windows, and Linux:
 *  1. Whole-screen glowing border indicator (click-through, follows all Spaces/monitors).
 *  2. Floating non-activating HUD pill with Hard Stop button (+ global Cmd+Shift+. on macOS).
 *  3. Inline command text input so the user can send instructions to Mirror VS from any screen/app.
 *
 * Communication protocol (JSON lines over stdin/stdout):
 *  - Node -> Helper (stdin):  {"type":"status","text":"...","running":true} | {"type":"hide"} | {"type":"quit"}
 *  - Helper -> Node (stdout): {"type":"stop"} | {"type":"command","text":"..."}
 */

import { ChildProcess, spawn } from "child_process"
import { EventEmitter } from "events"
import * as fs from "fs/promises"
import * as os from "os"
import * as path from "path"

export interface OverlayCommandEvent {
	type: "command"
	text: string
}

export interface OverlayStopEvent {
	type: "stop"
}

export type OverlayEvent = OverlayCommandEvent | OverlayStopEvent

const MAC_OVERLAY_SWIFT = String.raw`
import Cocoa
import Carbon

// Borderless click-through screen border window
class ScreenBorderWindow: NSWindow {
    init(screen: NSScreen) {
        super.init(
            contentRect: screen.frame,
            styleMask: [.borderless],
            backing: .buffered,
            defer: false
        )
        self.isOpaque = false
        self.backgroundColor = .clear
        self.ignoresMouseEvents = true
        self.hasShadow = false
        self.level = .statusBar
        self.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary]

        let view = NSView(frame: NSRect(origin: .zero, size: screen.frame.size))
        view.wantsLayer = true
        view.layer?.borderWidth = 3.0
        view.layer?.borderColor = NSColor.systemTeal.withAlphaComponent(0.85).cgColor
        view.layer?.cornerRadius = 8.0
        self.contentView = view
    }
}

// Floating non-activating HUD panel with status, command input, and Hard Stop button
class HudPanel: NSPanel, NSTextFieldDelegate {
    let statusDot = NSView()
    let statusLabel = NSTextField(labelWithString: "Mirror VS controlling device...")
    let inputField = NSTextField()
    let stopButton = NSButton(title: "Stop", target: nil, action: nil)

    init(screen: NSScreen) {
        let width: CGFloat = 540
        let height: CGFloat = 44
        let vf = screen.visibleFrame
        let x = vf.origin.x + (vf.size.width - width) / 2.0
        let y = vf.origin.y + vf.size.height - height - 14.0

        super.init(
            contentRect: NSRect(x: x, y: y, width: width, height: height),
            styleMask: [.nonactivatingPanel, .borderless],
            backing: .buffered,
            defer: false
        )
        self.isOpaque = false
        self.backgroundColor = .clear
        self.hasShadow = true
        self.level = .statusBar
        self.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        self.hidesOnDeactivate = false
        self.isMovableByWindowBackground = true

        let container = NSVisualEffectView(frame: NSRect(x: 0, y: 0, width: width, height: height))
        container.material = .hudWindow
        container.state = .active
        container.wantsLayer = true
        container.layer?.cornerRadius = 22
        container.layer?.masksToBounds = true
        container.layer?.borderWidth = 1
        container.layer?.borderColor = NSColor.white.withAlphaComponent(0.18).cgColor

        statusDot.frame = NSRect(x: 14, y: 17, width: 10, height: 10)
        statusDot.wantsLayer = true
        statusDot.layer?.cornerRadius = 5
        statusDot.layer?.backgroundColor = NSColor.systemTeal.cgColor
        container.addSubview(statusDot)

        statusLabel.frame = NSRect(x: 30, y: 13, width: 175, height: 18)
        statusLabel.font = NSFont.systemFont(ofSize: 12, weight: .medium)
        statusLabel.textColor = .white
        statusLabel.lineBreakMode = .byTruncatingTail
        container.addSubview(statusLabel)

        inputField.frame = NSRect(x: 212, y: 9, width: 238, height: 26)
        inputField.placeholderString = "Tell Mirror VS..."
        inputField.font = NSFont.systemFont(ofSize: 12)
        inputField.bezelStyle = .roundedBezel
        inputField.focusRingType = .none
        inputField.delegate = self
        inputField.target = self
        inputField.action = #selector(submitCommand)
        container.addSubview(inputField)

        stopButton.frame = NSRect(x: 458, y: 8, width: 70, height: 28)
        stopButton.bezelStyle = .rounded
        stopButton.contentTintColor = .systemRed
        stopButton.font = NSFont.systemFont(ofSize: 12, weight: .semibold)
        stopButton.target = self
        stopButton.action = #selector(triggerStop)
        container.addSubview(stopButton)

        self.contentView = container
    }

    override var canBecomeKey: Bool { return true }

    @objc func submitCommand() {
        let text = inputField.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        inputField.stringValue = ""
        emit(["type": "command", "text": text])
    }

    @objc func triggerStop() {
        emit(["type": "stop"])
    }

    func update(text: String, running: Bool) {
        statusLabel.stringValue = text.isEmpty ? "Mirror VS Device" : text
        statusDot.layer?.backgroundColor = (running ? NSColor.systemTeal : NSColor.systemGray).cgColor
    }

    func repositionToActiveScreen() {
        let mouseLoc = NSEvent.mouseLocation
        let targetScreen = NSScreen.screens.first(where: { NSMouseInRect(mouseLoc, $0.frame, false) }) ?? NSScreen.main ?? NSScreen.screens.first
        guard let screen = targetScreen else { return }
        let vf = screen.visibleFrame
        let x = vf.origin.x + (vf.size.width - frame.width) / 2.0
        let y = vf.origin.y + vf.size.height - frame.height - 14.0
        self.setFrameOrigin(NSPoint(x: x, y: y))
    }
}

func emit(_ dict: [String: Any]) {
    if let data = try? JSONSerialization.data(withJSONObject: dict),
       let str = String(data: data, encoding: .utf8) {
        print(str)
        fflush(stdout)
    }
}

class OverlayDelegate: NSObject, NSApplicationDelegate {
    var borders: [ScreenBorderWindow] = []
    var hud: HudPanel?

    func applicationDidFinishLaunching(_ notification: Notification) {
        rebuildWindows()

        // Global Cmd+Shift+. hard stop hotkey
        NSEvent.addGlobalMonitorForEvents(matching: .keyDown) { event in
            let flags = event.modifierFlags.intersection(.deviceIndependentFlagsMask)
            if flags.contains([.command, .shift]) && event.charactersIgnoringModifiers == "." {
                emit(["type": "stop"])
            }
        }

        // Watch screen configuration changes (e.g. monitor plug/unplug)
        NotificationCenter.default.addObserver(
            forName: NSApplication.didChangeScreenParametersNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            self?.rebuildWindows()
        }

        // Read commands from stdin on background thread
        DispatchQueue.global(qos: .userInitiated).async {
            while let line = readLine() {
                guard let data = line.data(using: .utf8),
                      let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                      let type = obj["type"] as? String else { continue }
                DispatchQueue.main.async {
                    switch type {
                    case "status":
                        let text = obj["text"] as? String ?? ""
                        let running = obj["running"] as? Bool ?? true
                        self.hud?.repositionToActiveScreen()
                        self.hud?.update(text: text, running: running)
                        for b in self.borders { b.orderFrontRegardless() }
                        self.hud?.orderFrontRegardless()
                    case "hide":
                        for b in self.borders { b.orderOut(nil) }
                        self.hud?.orderOut(nil)
                    case "quit":
                        NSApp.terminate(nil)
                    default:
                        break
                    }
                }
            }
            DispatchQueue.main.async { NSApp.terminate(nil) }
        }
    }

    func rebuildWindows() {
        for b in borders { b.close() }
        borders = NSScreen.screens.map { ScreenBorderWindow(screen: $0) }
        for b in borders { b.orderFrontRegardless() }

        let targetScreen = NSScreen.main ?? NSScreen.screens.first
        if let screen = targetScreen {
            if hud == nil {
                hud = HudPanel(screen: screen)
            } else {
                hud?.repositionToActiveScreen()
            }
            hud?.orderFrontRegardless()
        }
    }
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let delegate = OverlayDelegate()
app.delegate = delegate
app.run()
`

const WINDOWS_OVERLAY_PS = `
Add-Type -AssemblyName PresentationFramework,PresentationCore,WindowsBase,System.Windows.Forms
$code = @"
using System;
using System.Runtime.InteropServices;
public class Win32Overlay {
    public const int GWL_EXSTYLE = -20;
    public const int WS_EX_TRANSPARENT = 0x20;
    public const int WS_EX_TOOLWINDOW = 0x80;
    [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr hwnd, int index);
    [DllImport("user32.dll")] public static extern int SetWindowLong(IntPtr hwnd, int index, int newStyle);
}
"@
Add-Type -TypeDefinition $code -ErrorAction SilentlyContinue

$borders = @()
foreach ($scr in [System.Windows.Forms.Screen]::AllScreens) {
    $bw = New-Object System.Windows.Window
    $bw.WindowStyle = 'None'
    $bw.AllowsTransparency = $true
    $bw.Background = [System.Windows.Media.Brushes]::Transparent
    $bw.Topmost = $true
    $bw.ShowInTaskbar = $false
    $bw.ShowActivated = $false
    $bw.Left = $scr.Bounds.X
    $bw.Top = $scr.Bounds.Y
    $bw.Width = $scr.Bounds.Width
    $bw.Height = $scr.Bounds.Height
    $border = New-Object System.Windows.Controls.Border
    $border.BorderThickness = New-Object System.Windows.Thickness(3)
    $border.BorderBrush = New-Object System.Windows.Media.SolidColorBrush([System.Windows.Media.Color]::FromArgb(215, 20, 184, 166))
    $bw.Content = $border
    $bw.Add_SourceInitialized({
        param($s, $e)
        $hwnd = (New-Object System.Windows.Interop.WindowInteropHelper($s)).Handle
        $ex = [Win32Overlay]::GetWindowLong($hwnd, [Win32Overlay]::GWL_EXSTYLE)
        [Win32Overlay]::SetWindowLong($hwnd, [Win32Overlay]::GWL_EXSTYLE, $ex -bor [Win32Overlay]::WS_EX_TRANSPARENT -bor [Win32Overlay]::WS_EX_TOOLWINDOW) | Out-Null
    })
    $bw.Show()
    $borders += $bw
}

$hud = New-Object System.Windows.Window
$hud.WindowStyle = 'None'
$hud.AllowsTransparency = $true
$hud.Background = [System.Windows.Media.Brushes]::Transparent
$hud.Topmost = $true
$hud.ShowInTaskbar = $false
$hud.Width = 540
$hud.Height = 46
$primary = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
$hud.Left = $primary.X + ($primary.Width - 540) / 2
$hud.Top = $primary.Y + 12

$pill = New-Object System.Windows.Controls.Border
$pill.CornerRadius = New-Object System.Windows.CornerRadius(22)
$pill.Background = New-Object System.Windows.Media.SolidColorBrush([System.Windows.Media.Color]::FromArgb(235, 24, 24, 28))
$pill.BorderThickness = New-Object System.Windows.Thickness(1)
$pill.BorderBrush = New-Object System.Windows.Media.SolidColorBrush([System.Windows.Media.Color]::FromArgb(60, 255, 255, 255))
$pill.Padding = New-Object System.Windows.Thickness(14, 6, 10, 6)

$panel = New-Object System.Windows.Controls.DockPanel
$statusLbl = New-Object System.Windows.Controls.TextBlock
$statusLbl.Text = "Mirror VS controlling device..."
$statusLbl.Foreground = [System.Windows.Media.Brushes]::White
$statusLbl.VerticalAlignment = 'Center'
$statusLbl.Width = 180
$statusLbl.TextTrimming = 'CharacterEllipsis'
[System.Windows.Controls.DockPanel]::SetDock($statusLbl, 'Left')

$stopBtn = New-Object System.Windows.Controls.Button
$stopBtn.Content = "Stop"
$stopBtn.Width = 64
$stopBtn.Foreground = [System.Windows.Media.Brushes]::IndianRed
$stopBtn.FontWeight = 'Bold'
$stopBtn.Add_Click({ [Console]::Out.WriteLine('{"type":"stop"}'); [Console]::Out.Flush() })
[System.Windows.Controls.DockPanel]::SetDock($stopBtn, 'Right')

$inputBox = New-Object System.Windows.Controls.TextBox
$inputBox.Margin = New-Object System.Windows.Thickness(8, 2, 8, 2)
$inputBox.VerticalContentAlignment = 'Center'
$inputBox.Add_KeyDown({
    param($s, $e)
    if ($e.Key -eq 'Return') {
        $txt = $inputBox.Text.Trim()
        if ($txt.Length -gt 0) {
            $inputBox.Text = ""
            $json = @{ type = "command"; text = $txt } | ConvertTo-Json -Compress
            [Console]::Out.WriteLine($json)
            [Console]::Out.Flush()
        }
    }
})

$panel.Children.Add($statusLbl) | Out-Null
$panel.Children.Add($stopBtn) | Out-Null
$panel.Children.Add($inputBox) | Out-Null
$pill.Child = $panel
$hud.Content = $pill
$hud.Show()

$rs = [runspacefactory]::CreateRunspace()
$rs.Open()
$ps = [powershell]::Create()
$ps.Runspace = $rs
$ps.AddScript({
    param($hud, $statusLbl, $borders)
    while (($line = [Console]::In.ReadLine()) -ne $null) {
        try {
            $obj = $line | ConvertFrom-Json
            $hud.Dispatcher.Invoke([action]{
                if ($obj.type -eq "status") {
                    $statusLbl.Text = if ($obj.text) { $obj.text } else { "Mirror VS Device" }
                    foreach ($b in $borders) { $b.Show() }
                    $hud.Show()
                } elseif ($obj.type -eq "hide") {
                    foreach ($b in $borders) { $b.Hide() }
                    $hud.Hide()
                } elseif ($obj.type -eq "quit") {
                    foreach ($b in $borders) { $b.Close() }
                    $hud.Close()
                }
            })
        } catch {}
    }
}).AddArgument($hud).AddArgument($statusLbl).AddArgument($borders) | Out-Null
$ps.BeginInvoke() | Out-Null

$app = New-Object System.Windows.Application
$app.Run($hud) | Out-Null
`

const LINUX_OVERLAY_PY = `
import json, sys, threading
import tkinter as tk

root = tk.Tk()
root.overrideredirect(True)
root.attributes("-topmost", True)
try:
    root.attributes("-alpha", 0.94)
except Exception:
    pass

sw = root.winfo_screenwidth()
w, h = 540, 44
x = max(0, (sw - w) // 2)
root.geometry(f"{w}x{h}+{x}+14")
root.configure(bg="#18181c", highlightbackground="#14b8a6", highlightthickness=2)

status_var = tk.StringVar(value="Mirror VS controlling device...")
lbl = tk.Label(root, textvariable=status_var, fg="white", bg="#18181c", width=22, anchor="w", font=("Sans", 10))
lbl.pack(side="left", padx=(12, 6))

entry = tk.Entry(root, bg="#27272e", fg="white", insertbackground="white", relief="flat", font=("Sans", 10))
entry.pack(side="left", fill="x", expand=True, padx=4, ipady=4)

def send_cmd(event=None):
    txt = entry.get().strip()
    if not txt:
        return
    entry.delete(0, tk.END)
    print(json.dumps({"type": "command", "text": txt}), flush=True)

entry.bind("<Return>", send_cmd)

def send_stop():
    print(json.dumps({"type": "stop"}), flush=True)

btn = tk.Button(root, text="Stop", command=send_stop, fg="#f87171", bg="#27272e", relief="flat", padx=10)
btn.pack(side="right", padx=(6, 10))

def read_stdin():
    for line in sys.stdin:
        try:
            msg = json.loads(line.strip())
            t = msg.get("type")
            if t == "status":
                txt = msg.get("text") or "Mirror VS Device"
                root.after(0, lambda v=txt: (status_var.set(v), root.deiconify()))
            elif t == "hide":
                root.after(0, root.withdraw)
            elif t == "quit":
                root.after(0, root.destroy)
                break
        except Exception:
            pass

threading.Thread(target=read_stdin, daemon=True).start()
root.mainloop()
`

export class DeviceOverlayService extends EventEmitter {
	private static instance: DeviceOverlayService | undefined
	private proc: ChildProcess | null = null
	private startPromise: Promise<void> | null = null
	private stdoutBuffer = ""
	private helperBinPath = path.join(os.tmpdir(), "mirror-device-overlay")
	private disabled = false

	public static getInstance(): DeviceOverlayService {
		if (!DeviceOverlayService.instance) {
			DeviceOverlayService.instance = new DeviceOverlayService()
		}
		return DeviceOverlayService.instance
	}

	/**
	 * Show the floating overlay & screen border with an initial status message.
	 * Safe to call repeatedly; updates status if already running.
	 */
	public async show(statusText = "Mirror VS controlling device...", running = true): Promise<void> {
		if (this.disabled) return
		try {
			await this.ensureStarted()
			this.send({ type: "status", text: statusText, running })
		} catch {
			// Headless / missing GUI toolkit — gracefully degrade
			this.disabled = true
		}
	}

	public updateStatus(statusText: string, running = true): void {
		if (this.disabled || !this.proc) return
		this.send({ type: "status", text: statusText, running })
	}

	public hide(): void {
		if (!this.proc) return
		this.send({ type: "hide" })
	}

	public dispose(): void {
		if (this.proc) {
			this.send({ type: "quit" })
			try {
				this.proc.kill()
			} catch {
				// Ignore
			}
			this.proc = null
		}
	}

	private send(payload: Record<string, unknown>): void {
		try {
			if (this.proc?.stdin && !this.proc.stdin.destroyed) {
				this.proc.stdin.write(`${JSON.stringify(payload)}\n`)
			}
		} catch {
			// Best-effort
		}
	}

	private async ensureStarted(): Promise<void> {
		if (this.proc && !this.proc.killed) return
		if (this.startPromise) return this.startPromise

		this.startPromise = (async () => {
			try {
				if (process.platform === "darwin") {
					await this.spawnMacOverlay()
				} else if (process.platform === "win32") {
					this.attachChild(spawn("powershell", ["-STA", "-NoProfile", "-NonInteractive", "-Command", "-"]))
					this.proc?.stdin?.write(`${WINDOWS_OVERLAY_PS}\n`)
				} else {
					if (!process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) {
						throw new Error("No display server available")
					}
					this.attachChild(spawn("python3", ["-u", "-c", LINUX_OVERLAY_PY]))
				}
			} finally {
				this.startPromise = null
			}
		})()

		return this.startPromise
	}

	private async spawnMacOverlay(): Promise<void> {
		try {
			await fs.access(this.helperBinPath)
		} catch {
			const swiftSrc = `${this.helperBinPath}.swift`
			await fs.writeFile(swiftSrc, MAC_OVERLAY_SWIFT, "utf8")
			const { execFile } = await import("child_process")
			const { promisify } = await import("util")
			await promisify(execFile)("swiftc", [swiftSrc, "-framework", "Cocoa", "-o", this.helperBinPath], {
				timeout: 120000,
			})
		}
		this.attachChild(spawn(this.helperBinPath, []))
	}

	private attachChild(child: ChildProcess): void {
		this.proc = child
		this.stdoutBuffer = ""

		child.stdout?.on("data", (chunk: Buffer) => {
			this.stdoutBuffer += chunk.toString("utf8")
			const lines = this.stdoutBuffer.split(/\r?\n/)
			this.stdoutBuffer = lines.pop() ?? ""
			for (const line of lines) {
				const trimmed = line.trim()
				if (!trimmed) continue
				try {
					const ev = JSON.parse(trimmed) as OverlayEvent
					if (ev.type === "stop") {
						this.emit("stop")
					} else if (ev.type === "command" && typeof ev.text === "string" && ev.text.trim()) {
						this.emit("command", ev.text.trim())
					}
				} catch {
					// Ignore non-JSON stdout
				}
			}
		})

		child.on("exit", () => {
			if (this.proc === child) {
				this.proc = null
			}
		})
		child.on("error", () => {
			if (this.proc === child) {
				this.proc = null
			}
		})
	}
}
