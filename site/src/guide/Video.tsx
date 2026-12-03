// A YouTube video in a chalk frame that asks nothing of YouTube until it's played: a local poster with a play
// button, swapped for the player (from youtube-nocookie.com) on the click. Its title under it is a plain link
// to the video's page.
import { useEffect, useRef, useState } from "react";
import { ChalkFrame } from "../Chalk";
import migrations from "./migrations-poster.jpg";

/** The videos the guide shows, by id: each one's poster, saved with the site. */
const POSTERS: Record<string, string> = { nXIgTQuhydA: migrations };

export function Video({ id, title }: { id: string; title: string }) {
  const [playing, setPlaying] = useState(false);
  const player = useRef<HTMLIFrameElement>(null);
  // The button goes as the player comes: focus goes to the player, not back to the top of the page.
  useEffect(() => {
    if (playing) player.current?.focus();
  }, [playing]);
  return (
    <figure className="doc-video">
      <div className="doc-video-frame chalk-boxed">
        <ChalkFrame />
        {/* The poster stays under the player while it loads, so the click shows something at once. */}
        {POSTERS[id] && <img src={POSTERS[id]} alt="" width={1280} height={720} />}
        {playing ? (
          <iframe
            ref={player}
            src={`https://www.youtube-nocookie.com/embed/${id}?autoplay=1`}
            title={title}
            allow="autoplay; encrypted-media; picture-in-picture"
            allowFullScreen
          />
        ) : (
          <button type="button" className="doc-video-play" aria-label={`Play video: ${title}`} onClick={() => setPlaying(true)}>
            <svg width="92" height="92" viewBox="0 0 76 76" aria-hidden="true" focusable="false">
              <circle className="doc-video-disc" cx="38" cy="38" r="33" />
              <g filter="url(#chalk)">
                <circle cx="38" cy="38" r="33" />
                <path d="M31 25 L53 38 L31 51 Z" />
              </g>
            </svg>
          </button>
        )}
      </div>
      <figcaption>
        <a href={`https://www.youtube.com/watch?v=${id}`} target="_blank" rel="noreferrer">
          {title}
        </a>
      </figcaption>
    </figure>
  );
}
