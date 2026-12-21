/**
 * Home's film (spec: Decisions > Media): film 04 "The day", the team's
 * Morning Workout at the Welcome Centre, served from `public/film/` as a
 * static asset. It plays muted with its words burned in, so the captions
 * file is there for anyone who turns the sound on with a screen reader.
 */
export const HOME_FILM = {
	src: "/film/the-day.mp4",
	poster: "/film/the-day-poster.webp",
	captions: "/film/the-day.vtt",
	/** What the film shows, for anyone who cannot see it. */
	label: "Film: the Fit Africa Fest team's Morning Workout on the lawn at the Welcome Centre, Ikeja.",
} as const;
