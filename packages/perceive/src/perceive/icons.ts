// Icon conventions people know: an icon without words is a comprehension check unless its drawing's library name, else
// its accessible name, matches a convention the person knows.
// General conventions (×, +, the bin) anyone knows; a kind of software's own only its users. A drawing that doesn't
// look the part isn't caught here.

export interface IconConvention {
  look: string;
  software: 'any' | string;
}

// Matched at the start of the name, so "Your account menu" (an avatar) is no hamburger.
const CONVENTIONS: { name: RegExp; look: string; software: string }[] = [
  // The kind of software's own come first: "Turn off Grain" is an eye in an image editor, not a power switch.
  { name: /^(turn (on|off)|hide|show(?! (more|less|all))|toggle visibility)\b/, look: 'eye', software: 'image editor' },
  { name: /^(lock|unlock)\b/, look: 'padlock', software: 'image editor' },
  { name: /^zoom\b/, look: 'magnifier with + or −', software: 'image editor' },
  { name: /^crop\b/, look: 'crop corners', software: 'image editor' },
  { name: /^(eyedropper|pick (a )?colou?r)\b/, look: 'eyedropper', software: 'image editor' },
  { name: /^more( actions| options)?$|^(options|overflow)$/, look: '⋯', software: 'any' },
  { name: /^(close|dismiss)\b/, look: '×', software: 'any' },
  { name: /^(delete|remove|trash|discard)\b/, look: 'bin', software: 'any' },
  { name: /^(add|new|create|insert)\b/, look: '+', software: 'any' },
  { name: /^(search|find)\b/, look: 'magnifier', software: 'any' },
  { name: /^(settings|preferences)\b/, look: 'gear', software: 'any' },
  { name: /^((open|main|toggle) )?(the )?(menu|navigation)$/, look: 'three lines', software: 'any' },
  { name: /^(undo|redo)\b/, look: 'curved arrow', software: 'any' },
  { name: /^(refresh|reload)\b/, look: 'circular arrow', software: 'any' },
  { name: /^(go )?(back|previous|next|forward)\b/, look: 'arrow', software: 'any' },
  { name: /^play\b/, look: 'play triangle', software: 'any' },
  { name: /^pause\b/, look: 'pause bars', software: 'any' },
  { name: /^(expand|collapse)\b/, look: 'chevron', software: 'any' },
  { name: /^((enter|exit) )?full ?screen\b/, look: 'four corners', software: 'any' },
  { name: /^download\b/, look: 'down arrow', software: 'any' },
  { name: /^(edit|rename)\b/, look: 'pencil', software: 'any' },
  { name: /^(copy|duplicate)\b/, look: 'two squares', software: 'any' },
  { name: /^help\b/, look: '?', software: 'any' },
  { name: /^(info|information|about|details)\b/, look: 'i in a circle', software: 'any' },
  { name: /^(done|confirm|apply|ok)$/, look: 'tick', software: 'any' },
  { name: /^(drag|reorder)\b/, look: 'grip dots', software: 'any' },
  { name: /^((toggle|switch|change) )?(the )?(colou?r )?(theme|dark mode|light mode|appearance)\b|^(switch to )?(dark|light)( mode)?$/, look: 'moon or sun', software: 'any' },
  { name: /^(notifications?|alerts?)\b/, look: 'bell', software: 'any' },
  { name: /^(go )?home\b/, look: 'house', software: 'any' },
  { name: /^((your|my) )?(account|profile|user)\b/, look: 'person silhouette', software: 'any' },
  { name: /^share\b/, look: 'share arrow', software: 'any' },
  { name: /^(favou?rites?|like|save to favou?rites)\b/, look: 'heart or star', software: 'any' },
  { name: /^upload\b/, look: 'up arrow', software: 'any' },
  { name: /^send\b/, look: 'paper plane', software: 'any' },
  { name: /^(attach|add (an )?attachment)\b/, look: 'paperclip', software: 'any' },
  { name: /^(filter|filters)\b/, look: 'funnel', software: 'any' },
  { name: /^(calendar|pick (a )?date)\b/, look: 'calendar', software: 'any' },
  { name: /^(cart|basket|bag)\b/, look: 'cart', software: 'any' },
  { name: /^(record|microphone|mic|dictate|speak)\b/, look: 'microphone', software: 'any' },
];

// The library name is the drawing a sighted person sees; the accessible name is only a proxy for it.
const DRAWINGS: { drawing: RegExp; as: string }[] = [
  { drawing: /^(settings|gear|cog|cogs|sliders?)\b/, as: 'settings' },
  { drawing: /^(x|xmark|close|times)\b/, as: 'close' },
  { drawing: /^(plus|add)\b/, as: 'add' },
  { drawing: /^(trash|bin|delete|garbage)\b/, as: 'delete' },
  { drawing: /^(search|magnif|zoom|loupe)/, as: 'search' },
  { drawing: /^(menu|bars|hamburger|list)\b/, as: 'menu' },
  { drawing: /^(more|dots|ellipsis|kebab|meatballs)\b/, as: 'more' },
  { drawing: /^(pencil|pen|edit)\b/, as: 'edit' },
  { drawing: /^(copy|clone|duplicate)\b/, as: 'copy' },
  { drawing: /^(download|arrow down to line)\b/, as: 'download' },
  { drawing: /^(upload)\b/, as: 'upload' },
  { drawing: /^(moon|sun|dark mode|light mode|brightness|contrast|theme)\b/, as: 'theme' },
  { drawing: /^(bell|notification)/, as: 'notifications' },
  { drawing: /^(home|house)\b/, as: 'home' },
  { drawing: /^(user|person|account|profile|avatar|circle user)\b/, as: 'account' },
  { drawing: /^(share)\b/, as: 'share' },
  { drawing: /^(heart|star|bookmark)\b/, as: 'favourite' },
  { drawing: /^(send|paper plane)\b/, as: 'send' },
  { drawing: /^(paperclip|attach)/, as: 'attach' },
  { drawing: /^(filter|funnel)\b/, as: 'filter' },
  { drawing: /^(calendar|date)\b/, as: 'calendar' },
  { drawing: /^(cart|shopping|basket|bag)\b/, as: 'cart' },
  { drawing: /^(mic|microphone)\b/, as: 'microphone' },
  { drawing: /^(eye)\b/, as: 'toggle visibility' },
  { drawing: /^(lock|unlock)\b/, as: 'lock' },
  { drawing: /^(undo|redo|rotate ccw|rotate cw)\b/, as: 'undo' },
  { drawing: /^(refresh|reload|rotate|sync)\b/, as: 'refresh' },
  { drawing: /^(play)\b/, as: 'play' },
  { drawing: /^(pause)\b/, as: 'pause' },
  { drawing: /^(help|question|circle help)\b/, as: 'help' },
  { drawing: /^(info|circle info|information)\b/, as: 'info' },
  { drawing: /^(check|tick)\b/, as: 'done' },
  { drawing: /^(chevron|caret|angle)\b/, as: 'expand' },
  { drawing: /^(arrow (left|right)|back|forward)\b/, as: 'back' },
  { drawing: /^(expand|maximize|fullscreen)\b/, as: 'full screen' },
  { drawing: /^(grip|drag)\b/, as: 'drag' },
];

export function conventionOf(el: { iconName?: string; iconDrawing?: string }): IconConvention | undefined {
  const d = (el.iconDrawing ?? '').toLowerCase().replace(/[-_]+/g, ' ').trim();
  const as = d ? DRAWINGS.find((x) => x.drawing.test(d))?.as : undefined;
  return iconConvention(as) ?? iconConvention(el.iconName);
}

export function iconConvention(name: string | undefined): IconConvention | undefined {
  const n = (name ?? '').replace(/\s*\([^)]*\)\s*$/, '').replace(/^[^:]*:\s*/, '').trim().toLowerCase();
  const c = n ? CONVENTIONS.find((x) => x.name.test(n)) : undefined;
  return c ? { look: c.look, software: c.software } : undefined;
}

export function knowsConvention(c: IconConvention, software: string[] | undefined): boolean {
  return c.software === 'any' || (software ?? []).some((s) => s.toLowerCase() === c.software);
}
