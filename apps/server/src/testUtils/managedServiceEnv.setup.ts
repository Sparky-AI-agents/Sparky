// Agents inside a managed Sparky service inherit its home and boot unit; CI has neither.
for (const name of ["SPARKY_HOME", "SPARKY_BOOT_SERVICE_UNIT"]) {
  delete process.env[name];
}
