// Editor controller placeholder: replaced by the full renderer + interaction in the next commit.
export class Editor {
  canvas: HTMLCanvasElement;
  constructor(public host: HTMLElement) {
    this.canvas = document.createElement('canvas');
    host.appendChild(this.canvas);
  }
  destroy() { this.canvas.remove(); }
}
