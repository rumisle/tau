import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
	plugins: [react(), tailwindcss()],
	resolve: {
		alias: {
			"@": path.resolve(import.meta.dirname, "src"),
			// tau's protocol client, shared with the desktop client and the server's tests
			"tau-client": path.resolve(import.meta.dirname, "../../client/src"),
		},
	},
	server: {
		host: "127.0.0.1",
		port: 5180,
		strictPort: true,
		allowedHosts: true,
		fs: { allow: [path.resolve(import.meta.dirname, "../..")] },
	},
});
