# The Chūbō Viewer package. Build it with any nixpkgs:
#   pkgs.callPackage ./package.nix { }
{
  lib,
  buildNpmPackage,
  nodejs_24,
}:
let
  packageJson = lib.importJSON ./package.json;
in
buildNpmPackage {
  pname = "chubo-viewer";
  inherit (packageJson) version;
  src = lib.fileset.toSource {
    root = ./.;
    fileset = lib.fileset.unions [
      ./package.json
      ./package-lock.json
      ./tsconfig.json
      ./tsconfig.web.json
      ./vite.config.ts
      ./src
      ./web
    ];
  };
  nodejs = nodejs_24;
  npmDepsHash = "sha256-NX+zNXQ0W7w5fuFZUsHvgc1QOxOiv+pirYqnFA1EphA=";
  # Build explicitly once; do not rerun prepack or dependency lifecycle
  # scripts during the offline install and packaging phases.
  npmFlags = [ "--ignore-scripts" ];
  npmBuildScript = "build";
  meta = {
    description = "Local Markdown folder viewer and editor";
    homepage = "https://github.com/novainsilico/chubo-viewer";
    license = lib.licenses.mit;
    mainProgram = "chubo-viewer";
    platforms = lib.platforms.linux;
  };
}
