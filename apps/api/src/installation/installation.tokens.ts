/** `InstallationDiagnosis`: the checks of `doctor` in this process (`DoctorInstallationDiagnosis`); the tests give a fake. */
export const INSTALLATION_DIAGNOSIS = Symbol('InstallationDiagnosis');
/** `RateLimiter` of the «Instalación» reads per administrator (`InMemoryRateLimiter`, per process). */
export const INSTALLATION_RATE_LIMITER = Symbol('InstallationRateLimiter');
/** `InstallationAddresses`: `PUBLIC_URL` and the return addresses, from the configuration the boot read. */
export const INSTALLATION_ADDRESSES = Symbol('InstallationAddresses');
