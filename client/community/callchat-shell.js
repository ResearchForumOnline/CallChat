(function () {
  "use strict";

  const DEFAULT_PROFILE = {
    edition: "community",
    label: "Community",
    shield: "optional",
    home: "https://callchat.org/",
    account: "https://callchat.org/chat/",
    security: "https://callchat.org/shield/",
    calls: "https://callchat.org/quantum-calls/",
    help: "https://callchat.org/manuals/",
    source: "https://github.com/ResearchForumOnline/CallChat"
  };

  function safeUrl(value, fallback) {
    if (typeof value !== "string" || !value.trim()) return fallback;
    try {
      const url = new URL(value, document.baseURI);
      return ["https:", "http:"].includes(url.protocol) ? url.href : fallback;
    } catch {
      return fallback;
    }
  }

  async function profile() {
    const controller = new AbortController();
    let timer;
    try {
      const request = fetch("client-profile.json", {
        credentials: "same-origin", cache: "no-store", signal: controller.signal
      }).then(response => response.ok ? response.json() : null);
      const deadline = new Promise(resolve => {
        timer = setTimeout(() => {
          resolve(null);
          controller.abort();
        }, 2500);
      });
      const data = await Promise.race([request, deadline]);
      if (!data || typeof data !== "object" || Array.isArray(data)) return DEFAULT_PROFILE;
      return {...DEFAULT_PROFILE, ...data};
    } catch {
      return DEFAULT_PROFILE;
    } finally {
      clearTimeout(timer);
    }
  }

  function icon(name) {
    const icons = {
      home: "⌂",
      security: "◆",
      calls: "◉",
      account: "●",
      help: "?",
      source: "<>"
    };
    return icons[name] || "•";
  }

  function command(name, label, href) {
    const link = document.createElement("a");
    link.className = "cc-command";
    link.href = safeUrl(href, DEFAULT_PROFILE[name]);
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.title = label;
    link.setAttribute("aria-label", label);
    link.innerHTML = `<span aria-hidden="true">${icon(name)}</span><b>${label}</b>`;
    return link;
  }

  function deviceError(error) {
    switch (error?.name) {
      case "NotAllowedError":
      case "SecurityError":
        return "Access blocked. Allow the device in site and system settings, then try again.";
      case "NotFoundError":
      case "OverconstrainedError":
        return "No matching device found. Connect a device and try again.";
      case "NotReadableError":
      case "AbortError":
        return "Device unavailable. Close other apps using it and try again.";
      default:
        return "Could not start the check. Verify your device and try again.";
    }
  }

  function installDeviceCheck(bar) {
    const dialog = document.createElement("dialog");
    if (typeof dialog.showModal !== "function") return;
    const check = document.createElement("button");
    check.className = "cc-check";
    check.type = "button";
    check.textContent = "Devices";
    check.setAttribute("aria-haspopup", "dialog");
    dialog.className = "cc-devices";
    dialog.setAttribute("aria-labelledby", "cc-device-title");
    dialog.innerHTML = `
      <h2 id="cc-device-title">Check call devices</h2>
      <p>Choose one device to test for up to 30 seconds. This check stays on your
         device. It doesn't record, send audio or video, or join a call.</p>
      <div class="cc-device-actions">
        <button type="button" data-kind="audio">Test microphone</button>
        <button type="button" data-kind="video">Test camera</button>
      </div>
      <video hidden muted playsinline aria-label="Local camera preview"></video>
      <meter hidden min="0" max="1" value="0" aria-label="Microphone level"></meter>
      <p role="status"></p>
      <button type="button" class="cc-done">Done</button>`;
    bar.append(check, dialog);
    const buttons = dialog.querySelectorAll("[data-kind]");
    const video = dialog.querySelector("video");
    const meter = dialog.querySelector("meter");
    const status = dialog.querySelector("[role=status]");
    let active = null;

    function release(stream) {
      stream?.getTracks().forEach(track => track.stop());
    }

    function stop(message = "") {
      const run = active;
      if (!run) return;
      active = null;
      clearTimeout(run.deadline);
      clearInterval(run.sample);
      run.events.abort();
      release(run.stream);
      if (video.srcObject) {
        video.pause();
        video.srcObject = null;
      }
      video.hidden = meter.hidden = true;
      meter.value = 0;
      run.source?.disconnect();
      run.analyser?.disconnect();
      run.context?.close().catch(() => {});
      run.button.textContent = run.label;
      status.textContent = message;
    }

    async function microphone(run) {
      const Context = window.AudioContext || window.webkitAudioContext;
      if (!Context) {
        stop("This browser cannot show the microphone level. Try a different browser.");
        return;
      }
      const context = run.context = new Context();
      run.source = context.createMediaStreamSource(run.stream);
      const analyser = run.analyser = context.createAnalyser();
      analyser.fftSize = 512;
      // Measure input without connecting the microphone to a speaker.
      run.source.connect(analyser);
      if (context.state === "suspended") await context.resume();
      if (run !== active) return;
      const data = new Uint8Array(analyser.fftSize);
      meter.hidden = false;
      run.sample = setInterval(() => {
        analyser.getByteTimeDomainData(data);
        let peak = 0;
        for (const value of data) peak = Math.max(peak, Math.abs(value - 128));
        meter.value = peak / 128;
      }, 80);
    }

    async function toggle(button) {
      if (active?.button === button) return stop("Check stopped.");
      stop();
      if (document.hidden || !dialog.open) return;
      if (window.isSecureContext === false) {
        status.textContent = "Open CallChat over HTTPS to test devices.";
        return;
      }
      if (!navigator.mediaDevices?.getUserMedia) {
        status.textContent = "Device access is unavailable in this browser. Try a supported browser.";
        return;
      }
      const audio = button.dataset.kind === "audio";
      const run = active = {button, label: button.textContent, events: new AbortController()};
      run.deadline = setTimeout(() => stop("Check timed out after 30 seconds. Try again when ready."), 30000);
      button.textContent = "Stop check";
      status.textContent = "Waiting for device access. Check your browser’s permission prompt.";
      try {
        const stream = await navigator.mediaDevices.getUserMedia({audio, video: !audio});
        // A permission prompt may outlive Stop, navigation or a newer test.
        if (run !== active) return release(stream);
        run.stream = stream;
        const track = stream.getTracks().find(t => t.kind === button.dataset.kind && t.readyState === "live");
        if (!track) return stop("No active device found. Connect a device and try again.");
        const options = {signal: run.events.signal};
        const disconnected = () => stop("Device disconnected. Reconnect it and try again.");
        track.addEventListener("ended", disconnected, options);
        stream.addEventListener("inactive", disconnected, options);
        if (audio) {
          await microphone(run);
        } else {
          video.muted = true;
          video.srcObject = stream;
          video.hidden = false;
          video.addEventListener("error", disconnected, options);
          await video.play();
        }
        if (run !== active) return;
        const update = () => {
          status.textContent = track.muted ? "Input paused. Check your device."
            : audio ? "Speak and look for movement on the level meter." : "Local preview. Only you can see this.";
        };
        track.addEventListener("mute", update, options);
        track.addEventListener("unmute", update, options);
        update();
      } catch (error) {
        if (run !== active) return;
        if (!run.stream) stop(deviceError(error));
        else stop(audio ? "Could not start the level meter. Try another browser."
          : "Could not play the preview. Check video playback settings and try again.");
      }
    }

    check.addEventListener("click", () => {
      status.textContent = "";
      dialog.showModal();
    });
    for (const button of buttons) button.addEventListener("click", () => toggle(button));
    dialog.querySelector(".cc-done").addEventListener("click", () => {
      stop();
      dialog.close();
    });
    dialog.addEventListener("cancel", () => stop());
    dialog.addEventListener("close", () => { if (!dialog.open) stop(); });
    const listeners = new AbortController();
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) stop("Check stopped when the page was hidden.");
    }, {signal: listeners.signal});
    window.addEventListener("pagehide", () => stop("Check stopped."), {signal: listeners.signal});
    // An embedded host may remove the header without navigating away.
    const observer = new MutationObserver(() => {
      if (bar.isConnected) return;
      observer.disconnect();
      listeners.abort();
      stop();
    });
    observer.observe(document.body, {childList: true});
  }

  async function mount() {
    if (document.getElementById("callchat-command-bar")) return;
    const bar = document.createElement("header");
    bar.id = "callchat-command-bar";
    bar.setAttribute("aria-label", "CallChat controls");

    const brand = document.createElement("a");
    brand.className = "cc-brand";
    brand.setAttribute("aria-label", "CallChat home");
    brand.target = "_blank";
    brand.rel = "noopener noreferrer";
    brand.innerHTML = '<img src="callchat-logo.svg" alt=""><span><strong>CallChat</strong><small></small></span>';

    const commands = document.createElement("nav");
    commands.className = "cc-commands";
    const posture = document.createElement("div");
    posture.className = "cc-posture";
    bar.append(brand, commands, posture);
    installDeviceCheck(bar);
    document.body.append(bar);
    document.documentElement.classList.add("callchat-client");

    // Reserve the bar before awaiting the profile. A second script load must
    // neither start another request nor add a second set of device controls.
    const settings = await profile();
    brand.href = safeUrl(settings.home, DEFAULT_PROFILE.home);
    const label = typeof settings.label === "string" && settings.label.trim() || DEFAULT_PROFILE.label;
    brand.querySelector("small").textContent = Array.from(label).slice(0, 32).join("");
    commands.append(
      command("home", "Home", settings.home),
      command("security", "Shield", settings.security),
      command("calls", "Calls", settings.calls),
      command("account", "Account", settings.account),
      command("help", "Help", settings.help)
    );
    if (settings.edition === "community") commands.append(command("source", "Source", settings.source));

    posture.dataset.state = settings.shield === "included" ? "included" : "optional";
    posture.innerHTML = `<i></i><span>${settings.shield === "included" ? "ZMath included" : "Matrix secure"}</span>`;
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mount, {once: true});
  else mount();
})();
