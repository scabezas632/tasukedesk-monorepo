/** Hands the browser a file it already holds, under its name: a link to an object URL inside the shadow root, let go right after the click. */
export function saveFile(blob: Blob, filename: string, root: HTMLElement | DocumentFragment): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  link.hidden = true;
  root.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
