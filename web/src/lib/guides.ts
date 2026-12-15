import type { Language } from "./i18n";

export type Guide = {
  slug: string;
  datePublished: string;
  dateModified: string;
  title: Record<Language, string>;
  description: Record<Language, string>;
};

// Editorial long-form. Bodies live in src/components/guides/<Component>.astro;
// this registry drives the index list, sitemap, and JSON-LD metadata.
export const guides: Guide[] = [
  {
    slug: "how-to-download-claude-skills",
    datePublished: "2026-06-30",
    dateModified: "2026-12-15",
    title: {
      zh: "Claude Skills 下载来源与 Claude Code 安装指南",
      en: "How to download and install Claude Code skills"
    },
    description: {
      zh: "从 Anthropic 示例、开源仓库或市场找到 Claude Skills，检查 SKILL.md、依赖和许可，了解 Claude Code 的项目目录与个人目录如何选择。",
      en: "Find skills in Anthropic’s examples or a marketplace. Check SKILL.md, dependencies and licensing, then pick a project or personal folder in Claude Code."
    }
  },
  {
    slug: "choosing-a-skill-source",
    datePublished: "2026-06-30",
    dateModified: "2026-12-15",
    title: {
      zh: "如何挑选 skill 来源：合集、市场、仓库怎么选",
      en: "How to choose an agent skill source"
    },
    description: {
      zh: "五类 skill 来源各有取舍。按可信度、更新频率、定价和适用场景，讲清楚什么时候该用哪一类。",
      en: "Five kinds of skill sources, each with trade-offs. When to use which, by trust, freshness, pricing, and use case."
    }
  }
];

export function getGuides(): Guide[] {
  return guides;
}


export function getGuideBySlug(slug: string): Guide | undefined {
  return guides.find((guide) => guide.slug === slug);
}
