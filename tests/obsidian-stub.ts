// Test double for the types-only `obsidian` package, aliased in
// esbuild.test.mjs so bundled tests can import modules that reference
// Obsidian classes without the Obsidian runtime.
export class Plugin {
	app: unknown;
	manifest: unknown;

	constructor(app: unknown, manifest: unknown) {
		this.app = app;
		this.manifest = manifest;
	}

	async loadData(): Promise<unknown> {
		return {};
	}

	async saveData(_data: unknown): Promise<void> {}

	addCommand(_command: unknown): void {}

	addSettingTab(_tab: unknown): void {}

	registerEvent(_event: unknown): void {}
}

export class PluginSettingTab {
	constructor(_app: unknown, _plugin: unknown) {}
}

export class Modal {
	constructor(_app: unknown) {}
}

export class Notice {
	static messages: string[] = [];
	static instances: Notice[] = [];

	message: string;
	duration?: number;
	hidden = false;

	constructor(message: string, duration?: number) {
		this.message = message;
		this.duration = duration;
		Notice.messages.push(message);
		Notice.instances.push(this);
	}

	setMessage(message: string): this {
		this.message = message;
		Notice.messages.push(message);
		return this;
	}

	hide(): void {
		this.hidden = true;
	}
}

export class TFile {}

export class TextComponent {
	inputEl: unknown = {};
}

export class Setting {
	constructor(_containerEl: unknown) {}

	setName(_name: string): this {
		return this;
	}

	setDesc(_desc: string): this {
		return this;
	}

	addText(_cb: (text: TextComponent) => unknown): this {
		return this;
	}

	addButton(_cb: (button: unknown) => unknown): this {
		return this;
	}

	addToggle(_cb: (toggle: unknown) => unknown): this {
		return this;
	}

	addDropdown(_cb: (dropdown: unknown) => unknown): this {
		return this;
	}
}

export type App = unknown;

export function requestUrl(_req: unknown): Promise<never> {
	return Promise.reject(new Error('requestUrl is not available in tests'));
}

function yamlScalar(value: unknown): string {
	if (typeof value === 'string') return value;
	if (typeof value === 'number' || typeof value === 'boolean') return String(value);
	if (value instanceof Date) return value.toISOString();
	return String(value);
}

// Minimal YAML serializer covering the flat/nested/array shapes used in
// frontmatter — sufficient for tests, not a general YAML implementation.
export function stringifyYaml(obj: Record<string, unknown>): string {
	const lines: string[] = [];
	for (const [key, value] of Object.entries(obj)) {
		if (Array.isArray(value)) {
			if (value.length === 0) {
				lines.push(`${key}: []`);
			} else {
				lines.push(`${key}:`);
				for (const item of value) lines.push(`  - ${yamlScalar(item)}`);
			}
		} else if (value !== null && typeof value === 'object' && !(value instanceof Date)) {
			lines.push(`${key}:`);
			for (const [childKey, childValue] of Object.entries(value as Record<string, unknown>))
				lines.push(`  ${childKey}: ${yamlScalar(childValue)}`);
		} else {
			lines.push(`${key}: ${yamlScalar(value)}`);
		}
	}
	return lines.join('\n') + '\n';
}
