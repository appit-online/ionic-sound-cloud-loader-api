export const apiBaseUrl = "https://api-v2.soundcloud.com";

export const soundCloudUrl = "https://soundcloud.com";

// SoundCloud ships the id as `client_id:"…"` (current bundles) or `client_id=…` (older ones)
export const clientIdRegex = new RegExp(/client_id\s*[:=]\s*"?([\w]{32})/);

export const scriptUrl = new RegExp(
  /^https?:\/\/(www\.)?[-a-zA-Z0-9@:%._\\+~#=]{1,256}\.[a-zA-Z0-9()]{1,6}\b([-a-zA-Z0-9()@:%_\\+.~#?&//=]*)$/
);
