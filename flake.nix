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
        chubo-viewer = pkgs.callPackage ./package.nix { };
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
    )
    // {
      # For another flake or configuration: adds `pkgs.chubo-viewer`.
      overlays.default = final: _prev: {
        chubo-viewer = final.callPackage ./package.nix { };
      };
    };
}
