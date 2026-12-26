import type { BulletinWidget, WidgetDirectory } from '../../src/bulletins/application/ports/widget.directory.js';

export class InMemoryWidgetDirectory implements WidgetDirectory {
  constructor(public list: readonly BulletinWidget[] = []) {}

  widgets(): Promise<readonly BulletinWidget[]> {
    return Promise.resolve(this.list);
  }
}
