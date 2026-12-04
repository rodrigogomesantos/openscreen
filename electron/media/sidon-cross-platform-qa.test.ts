import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, it, vi } from "vitest";
import { registerVoiceTreatment } from "./voiceTreatmentIpc";
import { readVoiceWav, writeVoiceWav } from "./voiceWav";

const callbacks = vi.hoisted(() => new Map());
vi.mock("electron", () => ({
	app: { isPackaged: false, getAppPath: () => process.cwd(), getPath: () => path.resolve("qa-profile"), once: () => {} },
	ipcMain: { handle: (name, handler) => callbacks.set(name, handler) },
}));
vi.mock("./audioPeaks", async (original) => ({
	...(await original<typeof import("./audioPeaks")>()),
	resolveFfmpeg: () => path.resolve(process.env.VOICE_QA_FFMPEG!),
}));

it("exercises the packaged engine arguments and the real OpenScreen IPC processing paths", async () => {
	const platform = process.platform + "-" + process.arch;
	expect(platform).toBe(process.env.VOICE_QA_PLATFORM);
	const resultDir = path.resolve("qa-result");
	const source = path.resolve("qa-fixture/original.wav");
	const frames = await readVoiceWav(source);
	expect(frames.length).toBe(16 * 48000 * 2);
	const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
	const sourceHash = digest(await readFile(source));
	expect(sourceHash).toBe((await readFile("qa-fixture/sha256.txt", "utf8")).trim());
	const model = path.resolve("qa-profile/models/voice-treatment/sidon-v0.1-q8_0.gguf");
	const modelHash = digest(await readFile(model));
	expect(modelHash).toBe("8de6498eba9f1ee53371614cee2dcb8db8a7411cc5a43444cb912a456e023ade");
	await mkdir(resultDir, { recursive: true });
	await copyFile(source, path.join(resultDir, "original.wav"));
	const inputPreview = path.resolve("qa-fixture/first-eight.wav");
	await writeVoiceWav(inputPreview, frames.subarray(0, 8 * 48000 * 2));
	const engine = path.resolve("electron/native/bin", platform, "voice-treatment", "sidon",
		process.platform === "win32" ? "crispasr.exe" : "crispasr");
	for (const [input, name, length] of [[inputPreview, "direct-short", 8], [source, "direct-full", 16]] as const) {
		const output = path.join(resultDir, name + ".wav");
		execFileSync(engine, ["--s2s", "--gpu-backend", "cpu", "-t", "4", "-m", model, "-f", input, "--s2s-output", output],
			{ timeout: 180_000, stdio: "inherit" });
		expect((await readVoiceWav(output)).length).toBe(length * 48000 * 2);
	}
	registerVoiceTreatment({
		readableApprovedPath: (file) => file === source ? source : null,
		approveFilePath() {},
		outputRoot: () => path.resolve("qa-treatment"),
		// Keep renderer gain out of this engine comparison. The A/B player matches loudness afterward.
		measurePreviewGain: async () => null,
	});
	const invoke = callbacks.get("run-voice-treatment");
	const sender = { id: 1, once() {}, send() {}, isDestroyed: () => false };
	for (const [preview, name, length] of [[true, "openscreen-preview", 8], [false, "openscreen-apply", 16]] as const) {
		const generated = await invoke({ sender }, { id: name, sourcePath: source, video: false, mode: "enhance", preview, previewScope: "compare" });
		expect(generated).toMatchObject({ success: true });
		expect((await readVoiceWav(generated.path)).length).toBe(length * 48000 * 2);
		await copyFile(generated.path, path.join(resultDir, name + ".wav"));
		if (preview) await copyFile(generated.originalPreviewPath, path.join(resultDir, "openscreen-preview-original.wav"));
	}
	await writeFile(path.join(resultDir, "manifest.json"), JSON.stringify({
		platform, os: os.release(), sourceHash, modelHash,
		ffmpeg: execFileSync(path.resolve(process.env.VOICE_QA_FFMPEG!), ["-version"], {encoding: "utf8"}).split("\n")[0].trim(),
	}, null, 2));
}, 720_000);
