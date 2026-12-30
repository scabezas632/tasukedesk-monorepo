import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { WidgetBundleNotFoundError } from '../domain/widget-bundle.errors.js';
import type { TasuImage, TasuImageSource } from './ports/tasu-images.js';

export interface GetTasuImageQuery {
  readonly category: string;
  /** The name in the address: `<pose>.webp`. */
  readonly file: string;
}

/** ADR-0185 §4: an image of Tasu for the widget of a brand that chose its category. Public: no actor, nothing per product. */
export class GetTasuImage {
  constructor(private readonly source: TasuImageSource) {}

  execute({ category, file }: GetTasuImageQuery): Result<TasuImage, WidgetBundleNotFoundError> {
    const pose = /^([a-z-]+)\.webp$/.exec(file)?.[1];
    const image = pose === undefined ? undefined : this.source.image(category, pose);
    return image?.isSome() === true ? Ok(image.unwrap()) : Err(new WidgetBundleNotFoundError());
  }
}
