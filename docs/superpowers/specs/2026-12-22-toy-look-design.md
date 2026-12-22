# Toy look: visual redesign

**Intent.** The app works but looks like a plain admin tool. Make it look like the toy it plans: moulded
plastic track on a playroom floor, easy to match to the pieces in your hands.

**Approaches.** Toy on the floor (picked), blueprint (crisp, but further from the real pieces), polish only
(wouldn't fix how hard height is to read). It stays a top-down drawing; 3D would be a separate project.

**Goals**
- Track: rounded beds with sleepers, rails and visible joints. Higher track casts a longer shadow and has a
  clear level badge. Buffers, station, docks, bucket and bridge get their own simple drawings.
- Builder: one-row toolbar with icons, less-used actions in a menu. Pieces grouped by type with bigger
  drawings. Support labels stay clear of piece codes. Piece counts visible on phones.
- Auto design: large previews, a few feature tags, repeated notes combined and tucked away.
- Everywhere: one colour and type style, a logo and icons, a helpful empty screen, matching dark mode,
  phone layout and exported drawing.

**Unchanged.** App behaviour, saved data, layout rules, keyboard shortcuts.

**Anti-goals.** No official Thomas artwork, names in the logo, or characters. Problems must stay as easy to
spot as before. Dragging must stay smooth on large layouts.

**Builder's calls.** Hand-drawn inline SVG icons (no icon library); fonts bundled with the app because the
desktop version works offline and blocks outside downloads.
