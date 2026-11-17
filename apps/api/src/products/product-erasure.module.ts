import { Module } from '@nestjs/common';
import type { InjectionToken, Provider } from '@nestjs/common';
import { ProductDataErasers } from './application/ports/product-data-eraser.js';
import type { ProductDataEraser } from './application/ports/product-data-eraser.js';
import { PRODUCT_DATA_ERASERS } from './products.tokens.js';

/**
 * ADR-0115 §3: the registry of every context's `ProductDataEraser`. A module of its own, importing nothing, so that each context's module (the store modules the
 * products module imports among them) registers its eraser without a cycle; `DeleteProduct` and `GetProductUsages` read it when they run, after the boot.
 */
@Module({
  providers: [{ provide: PRODUCT_DATA_ERASERS, useFactory: () => new ProductDataErasers() }],
  exports: [PRODUCT_DATA_ERASERS],
})
export class ProductErasureModule {}

/**
 * A provider that registers one context's eraser when its module is built: `build` receives the `inject` tokens in order. The module that lists it imports
 * `ProductErasureModule`. Nothing injects the provider itself.
 */
export function productEraserRegistration(name: string, build: (...deps: never[]) => ProductDataEraser, inject: readonly InjectionToken[]): Provider {
  return {
    provide: Symbol(`ProductDataEraserRegistration(${name})`),
    useFactory: (erasers: ProductDataErasers, ...deps: never[]): true => {
      erasers.register(build(...deps));
      return true;
    },
    inject: [PRODUCT_DATA_ERASERS, ...inject],
  };
}
