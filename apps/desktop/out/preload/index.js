let electron = require("electron");
// src/preload/index.ts
function argumentValue(name, fallback) {
	const prefix = `--${name}=`;
	return process.argv.find((value) => value.startsWith(prefix))?.slice(prefix.length) ?? fallback;
}
electron.contextBridge.exposeInMainWorld("cashier", {
	apiBase: argumentValue("cashier-api", process.env.CASHIER_API ?? "http://127.0.0.1:4800"),
	deviceName: process.env.CASHIER_DEVICE_NAME ?? "كاشير",
	accessKey: process.env.CASHIER_ACCESS_KEY ?? "",
	localSetupToken: argumentValue("cashier-local-setup-token", process.env.CASHIER_LOCAL_SETUP_TOKEN ?? "")
});
