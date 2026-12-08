import { unified } from "@astrojs/markdown-remark";
import starlight from "@astrojs/starlight";
import { defineConfig } from "astro/config";
import starlightLinksValidator from "starlight-links-validator";
import starlightLlmsTxt from "starlight-llms-txt";
import { remarkBase } from "./src/remark-base.ts";
import { DOCS, syncAll } from "./scripts/sync.ts";

/**
 * Served at https://openbone.io by a Cloudflare static-assets Worker (wrangler.jsonc). To host it somewhere else, build with SITE_URL and,
 * for a sub-folder, SITE_BASE (e.g. SITE_URL=https://uxcentury.github.io SITE_BASE=/open-bone).
 */
const siteUrl = process.env.SITE_URL ?? "https://openbone.io";
const base = process.env.SITE_BASE ?? "/";
const GITHUB = "https://github.com/UXCentury/open-bone";

const imported = (prefix: string) => DOCS.filter((d) => d.slug.startsWith(`${prefix}/`)).map((d) => d.slug);

export default defineConfig({
  site: siteUrl,
  base,
  trailingSlash: "always",
  // Sätteri (Astro 7's default Markdown engine) takes no remark plugins; the unified processor does.
  markdown: { processor: unified({ remarkPlugins: [[remarkBase, { base }]] }) },
  integrations: [
    {
      // Pull the repository's docs, examples and web player in before Astro reads the content.
      name: "openbone-sync",
      hooks: {
        "astro:config:setup": async ({ logger }) => {
          await syncAll();
          logger.info("imported the repository docs, the examples and the web player");
        },
      },
    },
    starlight({
      title: "OpenBone",
      description: "Open-source 2D skeletal animation: rig it like Spine, make it interactive like Rive, play it in every engine, and let an AI agent animate it for you.",
      logo: { src: "../../brand/logo.svg", alt: "OpenBone" },
      favicon: "/favicon.svg",
      head: [
        { tag: "link", attrs: { rel: "apple-touch-icon", href: `${base.replace(/\/$/, "")}/apple-touch-icon.png` } },
        { tag: "meta", attrs: { name: "theme-color", content: "#190826" } },
      ],
      social: [{ icon: "github", label: "GitHub", href: GITHUB }],
      editLink: { baseUrl: `${GITHUB}/edit/main/apps/website/` },
      // Last-updated dates from git: shown on pages, and as <lastmod> hints for search engines.
      lastUpdated: true,
      customCss: ["./src/styles/theme.css"],
      // Head: per-page social cards, JSON-LD and robots tags (src/components/Head.astro).
      components: { Head: "./src/components/Head.astro", Footer: "./src/components/Footer.astro", PageTitle: "./src/components/PageTitle.astro" },
      plugins: [
        starlightLinksValidator({ errorOnLocalLinks: true }),
        // /llms.txt, /llms-full.txt and /llms-small.txt: the docs as plain Markdown for AI assistants and AI search.
        starlightLlmsTxt({
          projectName: "OpenBone",
          description:
            "OpenBone is open-source (MIT) 2D skeletal animation: a desktop and web editor for Spine-style rigging (bones, weighted meshes, IK, path and physics constraints), Rive-style interactive state machines, sound and lip sync, exports to every format, native runtimes for web, Unity, Godot, Flutter, Swift, Android/libGDX, MonoGame and C/C++, a CLI, and an MCP server so AI agents can animate.",
          customSets: [
            { label: "Guides", paths: ["getting-started/**", "guides/**"], description: "how to rig, animate, make interactive, add sound, export, and use the CLI and the MCP server" },
            { label: "Engine quick starts", paths: ["engines/**", "runtimes/**", "packages/**"], description: "playing OpenBone files in each engine and runtime" },
            { label: "Community", paths: ["community/**"], description: "how to contribute: rules, best practices and pull requests" },
            { label: "Reference", paths: ["reference/**"], description: "file format, runtime specification, MCP tools, architecture" },
          ],
          exclude: ["index"],
        }),
      ],
      sidebar: [
        {
          label: "Start here",
          items: ["getting-started/introduction", "getting-started/install", "getting-started/quick-start", "getting-started/editor-tour", { label: "Live examples", link: "/examples/", badge: { text: "live", variant: "tip" } }],
        },
        {
          label: "Guides",
          items: [
            "guides/first-rig",
            "guides/import-and-autorig",
            "guides/animating",
            "guides/state-machines",
            "guides/audio-lip-sync",
            "guides/video-to-animation",
            "guides/particles",
            "guides/physics",
            "guides/exporting",
            "guides/mcp-agent",
            "guides/cli",
          ],
        },
        {
          label: "Engine quick starts",
          items: ["engines/web", "engines/unity", "engines/godot", "engines/flutter", "engines/swift", "engines/android-libgdx", "engines/monogame", "engines/cpp"],
        },
        { label: "Runtimes", collapsed: true, items: imported("runtimes") },
        { label: "Web packages", collapsed: true, items: imported("packages") },
        { label: "Reference", items: imported("reference") },
        {
          label: "Community",
          items: [
            { label: "Contributing", link: "/community/contributing/" },
            { label: "Report a security issue", link: "/reference/security/" },
            { label: "Discussions and issues", link: `${GITHUB}/issues`, attrs: { target: "_blank", rel: "noopener" } },
          ],
        },
      ],
    }),
  ],
});
