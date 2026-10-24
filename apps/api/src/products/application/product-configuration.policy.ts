// The policy lives in the shared kernel: every context that configures a product asks it (ADR-0017, ADR-0085 §7).
export { ProductConfigurationPolicy } from '../../shared/kernel/product-configuration.policy.js';
