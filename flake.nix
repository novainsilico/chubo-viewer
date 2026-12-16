{
  description = "Chūbō Viewer: a local Markdown folder viewer and editor";

  inputs = {
    nixpkgs.url = "github:nixos/nixpkgs/nixos-unstable";
    flake-utils.url = "github:numtide/flake-utils";
  };

  outputs =
    {
      self,
      nixpkgs,
      flake-utils,
    }:
    flake-utils.lib.eachDefaultSystem (
      system:
      let
        pkgs = nixpkgs.legacyPackages.${system};
        packageJson = builtins.fromJSON (builtins.readFile ./package.json);
        chubo-viewer = pkgs.buildNpmPackage {
          pname = "chubo-viewer";
          inherit (packageJson) version;
          src = pkgs.lib.fileset.toSource {
            root = ./.;
            fileset = pkgs.lib.fileset.unions [
              ./package.json
              ./package-lock.json
              ./tsconfig.json
              ./tsconfig.web.json
              ./vite.config.ts
              ./src
              ./web
            ];
          };
          nodejs = pkgs.nodejs_24;
          npmDepsHash = "sha256-18loS4x4/XiiLNPSTh/fJZmiv5McvcRkYl5Q2Tb+e0A=";
          # Build explicitly once; do not rerun prepack or dependency lifecycle
          # scripts during the offline install and packaging phases.
          npmFlags = [ "--ignore-scripts" ];
          npmBuildScript = "build";
          meta = {
            description = "Local Markdown folder viewer and editor";
            license = pkgs.lib.licenses.mit;
            mainProgram = "chubo-viewer";
            platforms = pkgs.lib.platforms.linux;
          };
        };
        shellPackages =
          with pkgs;
          [
            bashInteractive
            git
            nixfmt # Formats this flake.
            nodejs_24
            typescript-language-server
          ]
          # The Playwright configurations find the browser as `chromium` on PATH.
          ++ lib.optionals stdenv.hostPlatform.isLinux [ chromium ];
      in
      {

        devShells.default = pkgs.mkShell {
          packages = shellPackages;
          # Give Chromium the same fonts on every machine. Without a
          # monospace font, `monospace` falls back to a proportional font,
          # and the browser tests that measure code text fail.
          FONTCONFIG_FILE = pkgs.makeFontsConf {
            fontDirectories = [ pkgs.dejavu_fonts ];
          };
          shellHook = ''
            echo "Welcome to the chubo-viewer development shell!"
          '';
        };

        packages = pkgs.lib.optionalAttrs pkgs.stdenv.hostPlatform.isLinux {
          default = chubo-viewer;
          inherit chubo-viewer;
        };

        apps = pkgs.lib.optionalAttrs pkgs.stdenv.hostPlatform.isLinux {
          default = {
            type = "app";
            program = "${chubo-viewer}/bin/chubo-viewer";
          };
        };

      }
    );
}
