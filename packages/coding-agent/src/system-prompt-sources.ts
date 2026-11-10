/**
 * Source and section manifest for a built system prompt: which template
 * section or input produced which text.
 *
 * The prompt builder renders its templates twice: once plainly (the prompt the
 * model gets) and once tracking. The tracking render wraps every input value in
 * private-use marker characters, and the template engine reports where each
 * `{% section %}` it reached landed. Rendering lays out text without rewriting
 * values, so the tracking render with its markers removed is the prompt itself:
 * a marker's offset in the marker-free text is the exact offset of its value.
 * Nothing is searched for in the prompt and nothing is parsed out of it. A value
 * or section a template conditional left out never appears.
 */
import { prompt } from "@oh-my-pi/pi-utils";

export type SystemPromptSourceKind =
	| "custom-prompt"
	| "system-md"
	| "personality"
	| "skill"
	| "always-apply-rule"
	| "rule"
	| "internal-url"
	| "tool"
	| "tool-inventory"
	| "xdev-docs"
	| "workstation"
	| "model"
	| "context-file"
	| "nested-context"
	| "workspace-tree"
	| "workspace-root"
	| "repo-context"
	| "append"
	| "user-append"
	| "eval-prelude";

/** What an input is and where it came from. */
export interface SystemPromptSourceInfo {
	/** Stable per input: the same input keeps its id across rebuilds (`context-file:<path>`, `skill:<name>`). */
	id: string;
	kind: SystemPromptSourceKind;
	label: string;
	/** File the text was read from. */
	path?: string;
	/** Discovery level of `path`. */
	level?: "user" | "project" | "native";
	/** Distance of a project context file from the cwd (0 = the cwd). */
	depth?: number;
	/** Discovery provider that loaded the file (e.g. "Claude Code", "OMP"). */
	provider?: string;
	/** Setting the input is controlled by. */
	setting?: string;
	/** That setting's value, when it selects between variants. */
	value?: string;
}

/** An input located in the prompt: `systemPrompt[block].slice(start, end)` is its text. */
export interface SystemPromptSource extends SystemPromptSourceInfo {
	block: number;
	start: number;
	end: number;
}

/** A template switch: a value the template's conditionals read. */
export interface SystemPromptGate {
	name: string;
	/** The value as text (`true`, `3`, `eager`). */
	value: string;
	/** Setting the value came from. */
	setting?: string;
}

/** Which sections a build keeps. Tool schemas sent to the provider are not affected. */
export type PromptFilter = { mode: "exclude"; ids: string[] } | { mode: "only"; ids: string[] };

export const NO_PROMPT_FILTER: PromptFilter = { mode: "exclude", ids: [] };

/** The well-known section that lists the active tools. */
export const TOOLS_SECTION_ID = "tools";

export type PromptSectionKind = "template" | SystemPromptSourceKind | "session-section" | "memory-recall";

/** Where a template section is declared. */
export interface PromptSectionOrigin {
	/** Path relative to the omp package for bundled templates; the template's own path otherwise. */
	file: string;
	/** 1-based, inclusive: the lines of the opening and closing `{% section %}` tags and everything between. */
	startLine: number;
	endLine: number;
}

/** Why a section's emitted text is not the declaration's: a session text replacement. */
export interface PromptSectionReplacement {
	kind: "session";
	setting: "promptOverrides";
}

/** A template section or an input, located in `systemPrompt[block].slice(start, end)`. Children lie inside their parent. */
export interface PromptSection {
	/** Stable across rebuilds: `template:<path>`, `tools`, an input's source id, `session-section:<n>`, `memory-recall`. */
	id: string;
	parent: string | null;
	title: string;
	kind: PromptSectionKind;
	block: number;
	start: number;
	end: number;
	origin: PromptSectionOrigin | null;
	/** Inputs only: the same info as the matching `sources` entry. */
	source?: SystemPromptSourceInfo;
	/** The template conditionals directly around the section that held for it to render. */
	gates: SystemPromptGate[];
	/** The emitted text is a session replacement (`promptOverrides`), not the declared text. */
	replacement?: PromptSectionReplacement;
}

export type PromptSectionRef = Pick<
	PromptSection,
	"id" | "parent" | "title" | "kind" | "origin" | "source" | "replacement"
>;

export interface SystemPromptManifest {
	/** The template block 0 was rendered from. Text no source covers is that template's own. */
	template: {
		kind: "bundled" | "custom-prompt" | "template";
		/** Template or prompt file; absent for the bundled template and for literal text. */
		path?: string;
	};
	/** Active tool names, what the template's `"x" in tools` tests read. */
	tools: string[];
	gates: SystemPromptGate[];
	sources: SystemPromptSource[];
	/** Inputs that reached the prompt but could not be located. Locating is exact, so this stays empty. */
	unlocated: SystemPromptSourceInfo[];
	/** Template sections and inputs as a tree in prompt order, parents before children. */
	sections: PromptSection[];
	/** The filter this build applied. */
	filter: PromptFilter;
	/** Sections the filter removed (roots only). */
	excluded: PromptSectionRef[];
	/** Session text replacements this build applied (section id -> replacement text); absent when none. */
	overrides?: Record<string, string>;
}

/** A generated block of the appended prompt (memory, MCP routes, …) and where it came from. */
export type AppendPromptPart = SystemPromptSourceInfo & { text: string };

/** A block added to a built prompt later, with the section it makes up. */
export interface AppendedPromptBlock {
	id: string;
	kind: "session-section" | "memory-recall";
	title: string;
	text: string;
}

/** A block the session filter kept out of the prompt: what would have been appended. */
export type RemovedPromptBlock = Pick<AppendedPromptBlock, "id" | "kind" | "title">;

/** A manifest matched to a live prompt. Blocks from `builtBlocks` on were added after the build. */
export interface SystemPromptDescription extends SystemPromptManifest {
	builtBlocks: number;
}

const MANIFEST_LOG_SIZE = 8;

/** Extent of a block's non-whitespace text, or null when the block is blank. */
function trimmedExtent(text: string): { start: number; end: number } | null {
	const start = text.search(/\S/);
	return start < 0 ? null : { start, end: text.trimEnd().length };
}

/** A section covering the non-whitespace text of one whole block. */
export function wholeBlockSection(
	block: number,
	text: string,
	section: Pick<PromptSection, "id" | "title" | "kind" | "source" | "replacement">,
): PromptSection | null {
	// A deliberately empty replacement still reports the section, at the block's start.
	const extent = trimmedExtent(text) ?? (section.replacement ? { start: 0, end: 0 } : null);
	return (
		extent && {
			id: section.id,
			parent: null,
			title: section.title,
			kind: section.kind,
			block,
			...extent,
			origin: null,
			...(section.source ? { source: section.source } : {}),
			...(section.replacement ? { replacement: section.replacement } : {}),
			gates: [],
		}
	);
}

/**
 * Recent builds of one session. The agent's live prompt can be a build's
 * blocks plus blocks added later (a memory recall, session sections), an
 * extension's per-turn replacement, or an older build a newer one was
 * abandoned for, so the live prompt is matched against each recorded build
 * instead of assuming the last.
 */
export class SystemPromptManifestLog {
	readonly #builds: Array<{ blocks: readonly string[]; manifest: SystemPromptManifest }> = [];

	record(result: { systemPrompt: string[]; manifest?: SystemPromptManifest }): void {
		if (!result.manifest) return;
		this.#builds.push({ blocks: result.systemPrompt, manifest: result.manifest });
		if (this.#builds.length > MANIFEST_LOG_SIZE) this.#builds.shift();
	}

	/**
	 * `appended` names the blocks omp adds after a build; any other later block is reported as an unknown appended
	 * block. `removed` names the blocks the session filter kept out, listed as excluded after the build's own.
	 */
	describe(
		prompt: readonly string[],
		appended: readonly AppendedPromptBlock[] = [],
		removed: readonly RemovedPromptBlock[] = [],
	): SystemPromptDescription | null {
		for (let i = this.#builds.length - 1; i >= 0; i--) {
			const { blocks, manifest } = this.#builds[i];
			if (blocks.length <= prompt.length && blocks.every((block, index) => block === prompt[index])) {
				const unclaimed = [...appended];
				const sections = [...manifest.sections];
				for (let index = blocks.length; index < prompt.length; index++) {
					const claimed = unclaimed.findIndex(block => block.text === prompt[index]);
					const block = claimed >= 0 ? unclaimed.splice(claimed, 1)[0] : undefined;
					const section = wholeBlockSection(
						index,
						prompt[index],
						block ?? { id: `appended-block:${index}`, kind: "append", title: "Appended block" },
					);
					if (section) sections.push(section);
				}
				const excluded = [
					...manifest.excluded,
					...removed.map(({ id, kind, title }): PromptSectionRef => ({
						id,
						parent: null,
						title,
						kind,
						origin: null,
					})),
				];
				return { ...manifest, sections, excluded, builtBlocks: blocks.length };
			}
		}
		return null;
	}
}

// Unicode noncharacters: never part of interchanged text, so no input contains them.
const OPEN = "\uFDD0";
const CLOSE = "\uFDD1";
/** Marker index characters: one private-use code unit per tracked value. */
const INDEX_BASE = 0xe100;
const INDEX_LIMIT = 0xf8ff - INDEX_BASE;

export interface SourceMarkerOptions {
	/** Ids the filter removes: their sections render nothing and their input values are blank. */
	dropped?: (id: string) => boolean;
	/**
	 * Session text replacements by section, input, or template-text id. A
	 * section's replacement is its whole body, so its children do not render.
	 * The filter wins: a removed section is never resurrected by an override.
	 */
	overrides?: Readonly<Record<string, string>>;
	/** Setting id by template data name, for the gates of sections. */
	gateSettings?: Readonly<Record<string, string>>;
}

/**
 * Produces the marked or plain variant of every tracked value. `plain` returns
 * values unchanged, so a template rendered with it is the real prompt.
 */
export class SourceMarker {
	readonly #entries: SystemPromptSourceInfo[] | undefined;
	readonly #options: SourceMarkerOptions;

	private constructor(tracking: boolean, options: SourceMarkerOptions) {
		this.#entries = tracking ? [] : undefined;
		this.#options = options;
	}

	static plain(options: SourceMarkerOptions = {}): SourceMarker {
		return new SourceMarker(false, options);
	}

	static tracking(options: SourceMarkerOptions = {}): SourceMarker {
		return new SourceMarker(true, options);
	}

	/** Whether values are being marked; a plain marker returns every value unchanged. */
	get tracking(): boolean {
		return this.#entries !== undefined;
	}

	/** Whether a filter applies: section hooks are needed even for the plain render. */
	get filtering(): boolean {
		return this.#options.dropped !== undefined;
	}

	get entries(): readonly SystemPromptSourceInfo[] {
		return this.#entries ?? [];
	}

	get gateSettings(): Readonly<Record<string, string>> {
		return this.#options.gateSettings ?? {};
	}

	/** Whether the filter removes this section or input. */
	dropped(id: string): boolean {
		return this.#options.dropped?.(id) ?? false;
	}

	/** Whether session text replacements apply: section hooks are needed even for the plain render. */
	get overriding(): boolean {
		const overrides = this.#options.overrides;
		return overrides !== undefined && Object.keys(overrides).length > 0;
	}

	/** The session replacement text for `id`, when there is one. */
	override(id: string): string | undefined {
		const overrides = this.#options.overrides;
		return overrides && Object.hasOwn(overrides, id) ? overrides[id] : undefined;
	}

	/** The replacement metadata for `id`, when the session overrides its text. */
	replacement(id: string): PromptSectionReplacement | undefined {
		return this.override(id) !== undefined ? { kind: "session", setting: "promptOverrides" } : undefined;
	}

	/**
	 * Open and close markers for a value spanning several template fields (a
	 * skill's name through its description). Empty when not tracking, or when the
	 * marker budget is used up (the value then goes unreported).
	 */
	around(info: SystemPromptSourceInfo): [open: string, close: string] {
		const entries = this.#entries;
		if (!entries || entries.length >= INDEX_LIMIT) return ["", ""];
		const index = String.fromCharCode(INDEX_BASE + entries.length);
		entries.push(info);
		return [OPEN + index, CLOSE + index];
	}

	/**
	 * Wraps a whole value. Blank values stay as they are: templates and callers
	 * test them for content. A value the filter removes is blank.
	 */
	wrap(info: SystemPromptSourceInfo, text: string): string;
	wrap(info: SystemPromptSourceInfo, text: string | undefined): string | undefined;
	wrap(info: SystemPromptSourceInfo, text: string | undefined): string | undefined {
		if (this.dropped(info.id)) return "";
		const override = this.override(info.id);
		if (override !== undefined) {
			const [open, close] = this.around(info);
			return open + override + close;
		}
		if (!text?.trim()) return text;
		const [open, close] = this.around(info);
		return open + text + close;
	}
}

export function stripMarkers(text: string): string {
	return text.replace(/[\uFDD0\uFDD1][\uE100-\uF8FF]/g, "");
}

/** Section id of a template section name: `template:<name>`, except the well-known `tools`. */
export function sectionId(name: string): string {
	return name === TOOLS_SECTION_ID ? name : `template:${name}`;
}

/** The template a block was rendered from. */
export interface LocatedTemplate {
	file: string;
	source: string;
	/** Section name of the template's text outside its sections (`text`, `project/text`). */
	text: string;
	/** A template that declares no sections is this one section as a whole. */
	whole?: { id: string; title: string };
}

/** Whether a template declares `{% section %}` blocks. */
export function declaresSections(source: string): boolean {
	return /\{%-?\s*section\b/.test(source);
}

/**
 * Section hooks for one render of `template`, or undefined when none are
 * needed (no filter, no overrides, not tracking, or a template without sections).
 */
export function sectionOptions(marker: SourceMarker, template: LocatedTemplate): prompt.SectionOptions | undefined {
	if (!declaresSections(template.source) || (!marker.tracking && !marker.filtering && !marker.overriding)) {
		return undefined;
	}
	return {
		text: template.text,
		include: name => !marker.dropped(sectionId(name)),
		...(marker.overriding ? { replace: (name: string) => marker.override(sectionId(name)) } : {}),
	};
}

/** Text of a gate's value: a scalar as it is, `true` for anything the conditional merely found present. */
function gateValue(value: unknown): string {
	return typeof value === "boolean" || typeof value === "number" ? String(value) : "true";
}

function gatesOf(
	conditions: readonly prompt.SectionCondition[],
	settings: Readonly<Record<string, string>>,
): SystemPromptGate[] {
	return conditions.map(condition => {
		const root = condition.roots.find(candidate => settings[candidate] !== undefined);
		return {
			name: condition.negated ? `not ${condition.text}` : condition.text,
			value: condition.negated ? "true" : gateValue(condition.value),
			...(root !== undefined ? { setting: settings[root] } : {}),
		};
	});
}

/** A section or input of one block, placed in its final text. */
interface PlacedSection {
	ref: PromptSectionRef;
	gates: SystemPromptGate[];
	start: number;
	end: number;
	/** Text stretches and whole templates, then sections, then inputs: the first of equal extents contains the rest. */
	rank: number;
	order: number;
}

/**
 * The sections and inputs of one tracking render, placed in `final`, parents
 * before children and in prompt order. `final` is the render with its markers
 * removed, trimmed or not.
 */
function placeSections(
	rendered: prompt.Rendered,
	final: string,
	marker: SourceMarker,
	template: LocatedTemplate,
): PlacedSection[] {
	const marked = rendered.text;
	// Offset in the marker-free text of each offset of the marked text.
	const plainAt = new Int32Array(marked.length + 1);
	let plain = 0;
	for (let i = 0; i < marked.length; i++) {
		plainAt[i] = plain;
		const code = marked.charCodeAt(i);
		if (code === 0xfdd0 || code === 0xfdd1) {
			plainAt[++i] = plain;
			continue;
		}
		plain++;
	}
	plainAt[marked.length] = plain;
	const text = stripMarkers(marked);
	let lead = 0;
	if (text !== final) {
		if (text.trim() !== final) throw new Error("The tracking render differs from the prompt");
		lead = text.length - text.trimStart().length;
	}
	const at = (offset: number): number => Math.min(final.length, Math.max(0, plainAt[offset] - lead));
	const trimmed = (start: number, end: number): { start: number; end: number } => {
		while (start < end && /\s/.test(final[start]!)) start++;
		while (end > start && /\s/.test(final[end - 1]!)) end--;
		return { start, end };
	};

	const placed: PlacedSection[] = [];
	const origin = (startLine: number, endLine: number): PromptSectionOrigin => ({
		file: template.file,
		startLine,
		endLine,
	});
	const reported = rendered.sections ?? [];
	reported.forEach((section, order) => {
		if (!section.included) return;
		const extent = trimmed(at(section.start), at(section.end));
		// A deliberately empty replacement has no text but still reports the section.
		if (extent.start >= extent.end && !section.replaced) return;
		const id = sectionId(section.name);
		const replacement = section.replaced ? marker.replacement(id) : undefined;
		placed.push({
			ref: {
				id,
				parent: null,
				title: section.text ? "Template text" : section.title,
				kind: "template",
				origin: origin(section.startLine, section.endLine),
				...(replacement ? { replacement } : {}),
			},
			gates: section.text ? [] : gatesOf(section.conditions, marker.gateSettings),
			...extent,
			rank: section.text ? 0 : 1,
			order,
		});
	});
	if (template.whole && !reported.some(section => !section.text)) {
		const extent = trimmed(0, final.length);
		const replacement = marker.replacement(template.whole.id);
		if (extent.start < extent.end || replacement) {
			placed.push({
				ref: {
					id: template.whole.id,
					parent: null,
					title: template.whole.title,
					kind: "template",
					origin: origin(1, template.source.replace(/\n$/, "").split("\n").length),
					...(replacement ? { replacement } : {}),
				},
				gates: [],
				...extent,
				rank: 0,
				order: -1,
			});
		}
	}

	const opened = new Map<number, { order: number; start: number }>();
	let order = 0;
	for (let i = 0; i < marked.length; i++) {
		const code = marked.charCodeAt(i);
		if (code !== 0xfdd0 && code !== 0xfdd1) continue;
		const index = marked.charCodeAt(i + 1) - INDEX_BASE;
		if (code === 0xfdd0) {
			opened.set(index, { order: order++, start: i });
		} else {
			const open = opened.get(index);
			const info = marker.entries[index];
			opened.delete(index);
			if (open && info) {
				const extent = trimmed(at(open.start), at(i));
				const replacement = marker.replacement(info.id);
				if (extent.start < extent.end || replacement) {
					placed.push({
						ref: {
							id: info.id,
							parent: null,
							title: info.label,
							kind: info.kind,
							origin: null,
							source: info,
							...(replacement ? { replacement } : {}),
						},
						gates: [],
						...extent,
						rank: 2,
						order: open.order,
					});
				}
			}
		}
		i++;
	}

	placed.sort((a, b) => a.start - b.start || b.end - a.end || a.rank - b.rank || a.order - b.order);
	const stack: PlacedSection[] = [];
	for (const section of placed) {
		while (stack.length > 0) {
			const top = stack[stack.length - 1]!;
			if (top.start <= section.start && section.end <= top.end) break;
			stack.pop();
		}
		section.ref.parent = stack.at(-1)?.ref.id ?? null;
		stack.push(section);
	}
	return placed;
}

/** The sections and inputs a tracking render contains, as a tree: what a filter is resolved against. */
export function markedSections(
	rendered: prompt.Rendered,
	marker: SourceMarker,
	template: LocatedTemplate,
): PromptSectionRef[] {
	return placeSections(rendered, stripMarkers(rendered.text), marker, template).map(({ ref }) => ref);
}

/**
 * Which ids a filter removes, given the sections a build would render
 * unfiltered. `exclude` removes the listed ones and everything inside them.
 * `only` keeps the listed ones with everything inside them, and the ancestors
 * of those so they render their own text; it removes the rest of the tree.
 */
export function promptFilterDrops(
	filter: PromptFilter,
	tree: ReadonlyArray<Pick<PromptSectionRef, "id" | "parent">>,
): (id: string) => boolean {
	const listed = new Set(filter.ids);
	const parents = new Map(tree.map(node => [node.id, node.parent]));
	const within = (id: string, wanted: ReadonlySet<string>): boolean => {
		for (let at: string | null | undefined = id; at != null; at = parents.get(at)) {
			if (wanted.has(at)) return true;
		}
		return false;
	};
	if (filter.mode === "exclude") {
		if (listed.size === 0) return () => false;
		return id => within(id, listed);
	}
	const shown = new Set<string>();
	for (const { id } of tree) {
		if (!within(id, listed)) continue;
		for (let at: string | null | undefined = id; at != null && !shown.has(at); at = parents.get(at)) shown.add(at);
	}
	// An id the unfiltered build does not render (a tool the inventory does not list) is left alone:
	// removing it from the data could still switch off a section that is shown.
	return id => parents.has(id) && !shown.has(id) && !listed.has(id);
}

/** The sections of `tree` the filter removed whose parent stays. */
export function droppedRoots(tree: readonly PromptSectionRef[], dropped: (id: string) => boolean): PromptSectionRef[] {
	return tree.filter(node => dropped(node.id) && (node.parent === null || !dropped(node.parent)));
}

export interface LocateResult {
	sources: SystemPromptSource[];
	unlocated: SystemPromptSourceInfo[];
	/** Sections and inputs of the located blocks in prompt order. */
	sections: PromptSection[];
}

/**
 * Locates the sections and inputs of one block in its final text. `rendered`
 * is the tracking render; `final` is the block the model gets.
 */
export function locateSources(
	block: number,
	rendered: prompt.Rendered,
	final: string,
	marker: SourceMarker,
	into: LocateResult,
	template: LocatedTemplate,
): void {
	for (const { ref, gates, start, end } of placeSections(rendered, final, marker, template)) {
		if (ref.source) into.sources.push({ ...ref.source, block, start, end });
		into.sections.push({ ...ref, block, start, end, gates });
	}
}
