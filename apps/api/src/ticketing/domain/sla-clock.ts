// The SLA clocks are shared by ticketing (the customer's targets) and escalations (the level targets, ADR-0058 §6): they live in the kernel.
export * from '../../shared/kernel/sla-clock.js';
