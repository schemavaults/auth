/** Between a page's own title and the deployment's friendly name. */
export const PAGE_TITLE_SEPARATOR = " | " as const;

/**
 * The document title of a page: its own title, then the deployment's
 * (possibly white-label) friendly name, e.g. "Organizations | SchemaVaults Auth".
 */
export function formatPageTitle(page_title: string, friendly_name: string): string {
  return `${page_title}${PAGE_TITLE_SEPARATOR}${friendly_name}`;
}

export default formatPageTitle;
