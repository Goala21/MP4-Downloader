// Turns raw downloader output into something a person can act on: a short title saying what went wrong,
// and a message saying why and what to do. The website's own reason is kept as `reason`.
// signin: the popup offers a "sign-in from" browser choice. update: it offers "Update downloader".
const rules = [
  { re: /PLAYLIST/, title: 'That is a playlist or channel', message: 'Paste the link to one single video instead.' },
  { re: /^NESTED$/m, title: 'That is a channel page', message: 'Open the channel\'s Videos tab or one of its playlists, then paste that link instead.' },
  { re: /^LIVE$/m, title: 'This is a live stream', message: 'Live streams cannot be saved while they are running. Try again once the stream has ended.' },
  { re: /^UPCOMING$|Premieres in|This live event will begin|will begin in|Premiere will begin|is_upcoming/im, title: 'This video has not started yet', message: 'It is a premiere or a scheduled stream. You can download it once it has been released.' },
  { re: /DRM|protected by|Widevine|FairPlay/i, title: 'This video is copy protected', message: 'It uses DRM copy protection, which LoadForge cannot get around. Streaming services such as Netflix or Disney+ use this.' },
  { re: /members[- ]only|Join this channel|subscriber_only|available to this channel's members/i, title: 'This video is for channel members only', message: 'Only people who pay for a membership of this channel can watch it. Sign in with a member account in your browser, choose that browser below and try again.', signin: true },
  { re: /requires payment|rental|purchase this|premium_only|YouTube Premium/i, title: 'This is a paid video', message: 'It has to be bought, rented or watched with a paid subscription, so it cannot be downloaded for free.' },
  { re: /copyright|copyright claim/i, title: 'This video was removed for copyright', message: 'The website took it down after a copyright claim, so there is nothing left to download.' },
  { re: /account (associated with this video )?has been terminated|channel (has been|was) (removed|terminated)/i, title: 'The channel was removed', message: 'The account that uploaded this video no longer exists, so its videos are gone.' },
  { re: /removed by the uploader|has been removed|deleted video/i, title: 'This video was deleted', message: 'The uploader or the website removed it, so there is nothing left to download.' },
  { re: /Private video|private_video|This video is private/i, title: 'This video is private', message: 'Only people the owner has allowed can watch it. If that includes you, sign in to the site in your browser, choose that browser below and try again.', signin: true },
  { re: /age.restricted|confirm your age|Sign in to confirm your age|inappropriate for some users/i, title: 'This video is age restricted', message: 'The website only shows it to signed-in adults. Sign in to the site in your web browser, choose that browser below and try again.', signin: true },
  { re: /not a bot|Sign in to confirm|login required|log in|HTTP Error 401|cookies/i, title: 'The website wants you to sign in', message: 'The website will not hand the video over without a sign-in. Sign in to the site in your web browser first, then choose that browser below and try again. Firefox works most reliably.', signin: true },
  { re: /not available in your country|geo.?restrict|blocked it in your country|not available from your location/i, title: 'Not available in your country', message: 'The owner or the website has blocked this video where you are.' },
  { re: /could not (copy|find).*cookie|Failed to decrypt/i, title: 'Could not read your browser sign-in', message: 'LoadForge could not open your browser\'s sign-in. Close that browser completely and try again, or choose Firefox below.', signin: true },
  { re: /Unsupported URL/i, title: 'That website is not supported', message: 'LoadForge does not know how to get videos from that page. Check that the link opens a page with a video on it. If it does, updating the downloader may help.', update: true },
  { re: /No video formats found|no video could be found|There's no video in this/i, title: 'No video found at that link', message: 'The page did not contain a video LoadForge could read. Check that the link opens a page with a video on it. If it does, updating the downloader often fixes it.', update: true },
  { re: /Unable to extract|Unable to download JSON metadata|Signature extraction failed|nsig extraction failed|Some formats may be missing/i, title: 'The website has changed', message: 'The website changed how it serves videos, so the downloader needs an update. Press Update downloader, then try again.', update: true },
  { re: /Video unavailable|This video is not available|HTTP Error 404|HTTP Error 410/i, title: 'Video unavailable', message: 'The website says this video cannot be watched. It may have been removed or made private, or the link is mistyped. If it plays in your browser, update the downloader and try again.', update: true },
  { re: /HTTP Error 403|HTTP Error 429|Too Many Requests|rate.?limit/i, title: 'The website refused the download', message: 'The website blocked the download, usually because too many were asked for at once. Wait a few minutes, download fewer videos at the same time, update the downloader and try again.', update: true },
  { re: /Requested format is not available/i, title: 'That format is not available', message: 'This video is not offered in the format or quality you chose. Pick another format or quality, or update the downloader.', update: true },
  { re: /max-filesize|File is larger than max-filesize/i, title: 'The video is too large', message: 'It is bigger than the limit for previews. Download it without previewing instead.' },
  { re: /ENOSPC|No space left/i, title: 'Your disk is full', message: 'There is not enough free space to save the video. Free up some space or choose another folder.' },
  { re: /ENAMETOOLONG|File name too long/i, title: 'The file name is too long', message: 'Type a shorter file name, or choose a folder closer to the top of your drive.' },
  { re: /EACCES|EPERM|EROFS|Permission denied/i, title: 'Cannot save to that folder', message: 'LoadForge is not allowed to write there. Choose a different destination folder.' },
  { re: /Conversion failed|Postprocessing|ffmpeg exited|Error opening output/i, title: 'The video could not be converted', message: 'The video downloaded but turning it into the chosen file type failed. Try MP4 or MKV instead.' },
  { re: /ENOENT/, title: 'A file or folder is missing', message: 'Check that the destination folder still exists. Antivirus software can also remove the downloader.' },
  { re: /getaddrinfo|Failed to resolve|timed? ?out|net::ERR|fetch failed|Connection (reset|refused)|Unable to download webpage|Could not download|Network is unreachable/i, title: 'Connection problem', message: 'LoadForge could not reach the website. Check your internet connection and the link, then try again.' },
];

// The website's own words, without the downloader's prefix ("ERROR: [youtube] abc123: ").
function reasonOf(raw) {
  const lines = raw.split('\n').filter((l) => l.startsWith('ERROR'));
  const last = lines.length ? lines[lines.length - 1] : '';
  return last.replace(/^ERROR:\s*/, '').replace(/^\[[^\]]+\]\s*([\w-]+:\s*)?/, '').trim().slice(0, 300);
}

function explain(error) {
  const raw = String((error && error.message) || error);
  const hit = rules.find((r) => r.re.test(raw));
  const lines = raw.split('\n').filter((l) => l.startsWith('ERROR'));
  const detail = (lines.length ? lines.join('\n') : raw).slice(-1500);
  const reason = reasonOf(raw);
  if (!hit) {
    return {
      title: 'This video could not be downloaded',
      message: reason ? `The website said: “${reason}”. Updating the downloader fixes many problems.` : 'The details below say what happened. Updating the downloader fixes many problems.',
      detail, reason, open: !reason, update: true,
    };
  }
  return { title: hit.title, message: hit.message, detail, reason, signin: !!hit.signin, update: !!hit.update };
}

module.exports = { explain };
