// The live link between the MCP server and an open WoodCAD page, both on this computer. The page listens for events
// (Server-Sent Events, GET /events?page=<id>) and posts its project and selection whenever they change; the server
// applies Claude's edits to that project and sends it back. With several WoodCAD windows open, only the one used last
// is linked, so Claude never changes a project you weren't looking at.

import type { Project } from '../core/model.js';

export const LINK_PORT = 47323;
export const LINK_URL = `http://127.0.0.1:${LINK_PORT}`;

/** What the page posts to /state. */
export interface PageState {
  /** Which window this is (made up by the page when it loads). */
  page: string;
  /** The window has the keyboard focus: it becomes the linked one. */
  focused: boolean;
  /**
   * The last version of Claude's changes the page had applied when it posted. A post that hasn't caught up with
   * Claude's latest change (it was sent while that change was on its way) keeps its selection but not its project,
   * so Claude's next edit never starts from a project missing its last one.
   */
  seen: number;
  project: Project;
  selection: string[];
  fileName: string | null;
}

/** What the server sends the page. */
export type LinkEvent =
  /** Claude changed the project. */
  | { type: 'project'; project: Project; version: number }
  /** Claude started or stopped making changes: the page pauses hand edits meanwhile. */
  | { type: 'busy'; on: boolean }
  /** Claude asked to undo the last change. */
  | { type: 'undo'; version: number }
  /** Whether this window is the linked one. */
  | { type: 'active'; on: boolean };

/** Only pages served from this computer may connect. */
export function isLocalOrigin(origin: string | undefined): boolean {
  return !origin || /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(origin);
}
