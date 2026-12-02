const { _electron } = require("playwright");
const { expect } = require("@playwright/test");
(async () => {
  const checkout = require("node:path").resolve(__dirname, "..");
  const work = __dirname.replaceAll("\\", "/");
  const app = await _electron.launch({
    executablePath: process.env.OPENSCREEN_QA_PACKAGE_EXE,
    args: ["--user-data-dir=" + work + "/voice-packaged-profile"],
    cwd: checkout,
    env: { ...process.env,
      APPDATA: work + "/voice-packaged-profile/appdata",
      LOCALAPPDATA: work + "/voice-packaged-profile/localappdata",
      OPENSCREEN_DISABLE_CONTENT_PROTECTION: "1", DO_NOT_TRACK: "1",
    },
    timeout: 45000,
  });
  try {
    const session = await app.evaluate(({ app }) => ({
      packaged: app.isPackaged, profile: app.getPath("userData").replaceAll("\\","/"),
      resources: process.resourcesPath,
    }));
    expect(session.packaged).toBe(true);
    expect(session.profile.toLowerCase()).toBe((work + "/voice-packaged-profile").toLowerCase());
    const fs = require("node:fs");
    expect(fs.existsSync(session.resources + "/models/rnnoise/rnnoise.bin")).toBe(true);
    const first = await app.firstWindow();
    await first.waitForFunction(() => typeof window.electronAPI?.switchToEditor === "function");
    await first.evaluate(() => { void window.electronAPI.switchToEditor(); }).catch(() => {});
    const editor = await app.waitForEvent("window", { predicate: page => page.url().includes("windowType=editor"), timeout: 5000 })
      .catch(() => app.windows().find(win => win.url().includes("windowType=editor")));
    if (!editor) throw new Error("No editor");
    await expect(editor.getByTestId("preview")).toBeVisible({ timeout: 25000 });
    const supported = await editor.evaluate(() => window.electronAPI.availableVoiceTreatments());
    const modes = process.platform === "win32" && process.arch === "arm64" ? ["fast", "quality"] : ["fast", "quality", "enhance"];
    expect(supported).toEqual(modes);
    const projectId = await editor.evaluate(async (file) => {
      const ipc = async (action, payload) => {
        const response = await window.electronAPI.invokeNativeBridge({
          domain: "aiEdition", action, payload, requestId: crypto.randomUUID(),
        });
        if (!response.ok || response.data.success === false) throw new Error(JSON.stringify(response));
        return response.data;
      };
      const item = await ipc("document.create", { title: "Inline Voice " + Date.now() });
      await ipc("document.addAsset", { projectId: item.document.project.id, path: file, kind: "video" });
      return item.document.project.id;
    }, work + "/voice-packaged-profile/recordings/voice-fixture.mp4");
    await editor.addInitScript(() => {
      const create = AudioContext.prototype.createGain;
      AudioContext.prototype.createGain = function () {
        const node = create.call(this);
        (window.testGains ||= []).push(node);
        return node;
      };
    });
    await editor.reload({ waitUntil: "domcontentloaded" });
    await expect(editor.locator("video").first()).toHaveAttribute("src", /voice-fixture\.mp4/, {timeout:30000});
    const asset = () => editor.evaluate(async (id) => {
      const result = await window.electronAPI.invokeNativeBridge({
        domain: "aiEdition", action: "document.get", payload: { projectId: id }, requestId: crypto.randomUUID(),
      });
      return result.data.document.assets[0];
    }, projectId);
    const openAudioInspector = async () => {
      const button = editor.getByRole("button", { name: /^(audio settings|audio|áudio)$/i }).filter({ has: editor.locator("svg.lucide-audio-lines") }).first();
      await expect(button).toBeVisible({ timeout: 25000 });
      if ((await button.getAttribute("aria-pressed")) !== "true") await button.evaluate(node => node.click());
    };
    await openAudioInspector();
    const group = editor.getByRole("group", { name: /^(noise reduction|redução de ruído)$/i }).first();
    const toggle = group.getByRole("button", { name: /^(noise reduction|redução de ruído)$/i });
    const noise = group.getByRole("button", { name: /^(noise only|só ruído)$/i });
    const enhance = group.getByRole("button", { name: /^(noise \+ voice|ruído \+ voz)$/i });
    const fast = group.getByRole("button", { name: /^(fast|rápido)$/i });
    const quality = group.getByRole("button", { name: /^quality$|^qualidade$/i });
    const confirm = group.getByRole("button", { name: /yes, continue|sim, continuar/i });
    const mode = async () => (await asset()).voiceTreatment?.mode;
    const apply = group.getByRole("button", { name: /^(apply|aplicar)(?: \(|$)/i });
    const applied = group.getByRole("button", { name: /^(applied|aplicado)$/i });
    const reset = editor.getByRole("button", { name: /^(reset audio|redefinir áudio|restaurar áudio|resetar áudio)$/i });
    const mute = editor.getByRole("button", { name: /^(mute recording|silenciar a gravação)$/i });
    const progress = group.getByRole("progressbar");
    const preset = group.getByRole("button", {name:/^(fast|rápido)$/i});
    const audio = group.getByRole("group", {name:/^(preview|prévia)$/i}).locator("audio");
    const waitForPreview = async () => {
      try {
        await expect.poll(() => audio.evaluate(node => node.readyState), { timeout: 25000 }).toBeGreaterThanOrEqual(2);
      } catch (error) {
        console.error("Preview state:", await audio.evaluate(node => ({
          src: node.currentSrc, readyState: node.readyState, networkState: node.networkState,
          error: node.error ? {code: node.error.code, message: node.error.message} : null,
        })).catch(() => null));
        throw error;
      }
    };
    await toggle.press("Space");
    await confirm.click();
    await waitForPreview();
    await preset.click();
    await waitForPreview();
    await apply.click();
    await expect.poll(mode,{timeout:25000}).toBe("fast");
    const path = (await asset()).voiceTreatment.path;
    const marker = JSON.parse(fs.readFileSync(require("node:path").join(require("node:path").dirname(path), "voice-project.json")));
    expect(marker.projectId).toBe(projectId);
    await expect(editor.locator("video").first()).toHaveAttribute("src",/treated\.mp4/);
    await editor.reload({ waitUntil: "domcontentloaded" });
    await expect(editor.locator("video").first()).toHaveAttribute("src",/treated\.mp4/, {timeout:20000});
    expect((await asset()).voiceTreatment.path).toBe(path);
    if (!await toggle.isVisible()) {
      await openAudioInspector();
    }
    await expect(toggle).toHaveAttribute("aria-pressed","true");
    await toggle.press("Space");
    await expect.poll(mode,{timeout:10000}).toBeUndefined();
    await expect(editor.locator("video").first()).toHaveAttribute("src",/voice-fixture\.mp4/);
    for (const mode of modes.slice(1)) {
      const sourcePath = (await asset()).originalPath;
      const result = await editor.evaluate(async ({ mode, sourcePath }) => {
        const previewScope = "package-engines";
        const result = await window.electronAPI.runVoiceTreatment({
          id: crypto.randomUUID(), sourcePath, mode, video: true, preview: true, previewScope,
        });
        if (result.success) await window.electronAPI.discardVoicePreview(previewScope);
        return result;
      }, {mode, sourcePath});
      expect(result.success, JSON.stringify(result)).toBe(true);
      console.log(`Passed: ${mode} inference in the packaged app.`);
    }
    console.log("Passed: applies RNNoise, reloads the persisted derivative, and restores the source in the packaged app.");
  } finally {
    await app.close();
  }
})().catch(error => { console.error(error); process.exitCode=1; });
