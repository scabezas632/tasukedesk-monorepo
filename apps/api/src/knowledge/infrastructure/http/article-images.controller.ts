import { Controller, Get, Param, Post, Res, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import type { StreamableFile } from '@nestjs/common';
import { ApiBody, ApiConsumes, ApiResponse } from '@nestjs/swagger';
import { articleImageSchema } from '@tasuke/contracts';
import type { ArticleImage } from '@tasuke/contracts';
import { z } from 'zod';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { ReadArticleImage, UploadArticleImage } from '../../application/article-images.js';
import { ARTICLE_IMAGE_CONTENT_TYPE } from '../../application/ports/article-images.js';
import { articleImageResponse } from './article-image.response.js';
import type { HeaderSink } from './article-image.response.js';
import { ARTICLE_IMAGE_UPLOAD_FIELD, ArticleImageUploadInterceptor } from './article-image-upload.interceptor.js';
import type { UploadedArticleImagePart } from './article-image-upload.interceptor.js';

const productPath = z.object({ productId: z.string().min(1).max(100) });
type ProductPath = z.infer<typeof productPath>;
const imagePath = productPath.extend({ imageId: z.string().min(1).max(100) });
type ImagePath = z.infer<typeof imagePath>;

/** The images of the articles over HTTP (ADR-0170 §1). Agents only; the use cases decide (golden rule 9). */
@Controller({ path: 'knowledge/products', version: '1' })
@UseGuards(AgentAuthGuard)
export class ArticleImagesController {
  constructor(
    private readonly uploadImage: UploadArticleImage,
    private readonly readImage: ReadArticleImage,
  ) {}

  /**
   * Uploads an image to a product, as the multipart field `file`, for whoever writes in it; the text of its articles names it by the id answered here. At most 5 MB (413
   * `ARTICLE_IMAGE_TOO_LARGE`, cut while it streams), PNG, JPEG, WebP or GIF by its bytes (415 `UNSUPPORTED_ARTICLE_IMAGE_TYPE`, SVG included); 422 `INVALID_ARTICLE_IMAGE` without a file or
   * for one that cannot be read (`UNREADABLE`), that has too many pixels, those of all its frames together (`TOO_MANY_PIXELS`), or that is a PNG that moves (`ANIMATED`). It is kept upright
   * as WebP without metadata, at most 2000 px on its longer side: the size answered is the kept one. A GIF or a WebP that moves goes on moving, without an end and at most 1400 px on its
   * longer side: whoever shows it offers to pause it. An image that no article names and no course shows for a week is deleted.
   */
  @Post(':productId/images')
  @UseInterceptors(ArticleImageUploadInterceptor)
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    required: true,
    schema: {
      type: 'object',
      required: [ARTICLE_IMAGE_UPLOAD_FIELD],
      properties: { [ARTICLE_IMAGE_UPLOAD_FIELD]: { type: 'string', format: 'binary', description: 'The image (PNG, JPEG, WebP or GIF), at most 5 MB' } },
    },
  })
  @ApiOk(articleImageSchema, { status: 201, description: 'The image, ready to be named by an article of the product' })
  @ApiProblems(400, 401, 403, 413, 415, 422, 500)
  async upload(@Param({ schema: productPath }) path: ProductPath, @UploadedFile() file: UploadedArticleImagePart | undefined, @CurrentActor() actor: AgentActorRef): Promise<ArticleImage> {
    const bytes = file === undefined ? new Uint8Array(0) : new Uint8Array(file.buffer);
    return { ...orProblem(await this.uploadImage.execute({ actor, productId: path.productId, bytes })) };
  }

  /**
   * An image of a product, as WebP: any of them for whoever writes in the product, and for whoever only reads, one that an article published now shows. Anything else is the same 404
   * `ARTICLE_IMAGE_NOT_FOUND`, an image only a draft names included.
   */
  @Get(':productId/images/:imageId')
  @ApiResponse({ status: 200, description: 'The image, as WebP', content: { [ARTICLE_IMAGE_CONTENT_TYPE]: { schema: { type: 'string', format: 'binary' } } } })
  @ApiProblems(401, 403, 404, 422, 500)
  async read(@Param({ schema: imagePath }) path: ImagePath, @CurrentActor() actor: AgentActorRef, @Res({ passthrough: true }) response: HeaderSink): Promise<StreamableFile> {
    return articleImageResponse(orProblem(await this.readImage.execute({ actor, productId: path.productId, imageId: path.imageId })), response);
  }
}
