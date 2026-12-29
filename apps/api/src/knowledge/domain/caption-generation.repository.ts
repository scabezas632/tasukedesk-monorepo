import type { Option } from '../../shared/kernel/result.js';
import type { CaptionGeneration, CaptionGenerationEnd } from './caption-generation.js';

/** The subtitles being written for each video (ADR-0179 §7), in the organization of the context. They live and go with the row of their video. */
export interface CaptionGenerationRepository {
  /** That of a video of the product. Any letter case of the ids finds it; a value that is not an id finds nothing. */
  find(productId: string, videoId: string): Promise<Option<CaptionGeneration>>;
  /** Puts it in the place of the one the video had. Answers whether there is such a video. It joins the unit of work it is called in. */
  put(generation: CaptionGeneration): Promise<boolean>;
  /** Says how it ended, if it is still the one the video has and nobody had said it. Answers whether it did. It joins the unit of work it is called in. */
  end(generation: Pick<CaptionGeneration, 'id' | 'productId' | 'videoId'>, state: CaptionGenerationEnd): Promise<boolean>;
  remove(productId: string, videoId: string): Promise<void>;
}
