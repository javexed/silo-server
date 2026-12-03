import { createContext, useContext } from "react";

/** Turns a link to a music page of the full site into the link the shell around it uses. */
export type MusicHrefResolver = (href: string) => string;

const unchanged: MusicHrefResolver = (href) => href;

/**
 * How the music components' links are resolved. They build links to the full
 * site's pages; Silo Music provides a resolver that keeps them in the app.
 */
export const MusicHrefContext = createContext<MusicHrefResolver>(unchanged);

/** The resolver for music links under the shell this renders in. */
export function useMusicHref(): MusicHrefResolver {
  return useContext(MusicHrefContext);
}
