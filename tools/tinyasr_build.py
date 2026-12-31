"""Build the separate GPL TinyASR executable and its shared runtime assets.

Requires a Rust toolchain supporting edition 2024, with both musl targets:
rustup target add aarch64-unknown-linux-musl armv7-unknown-linux-musleabihf
The pinned upstream source is fetched without its large model files.
"""
import gzip
import hashlib
import os
from pathlib import Path
import shutil
import subprocess
import tarfile
import urllib.request

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / ".cache"
SOURCE = CACHE / "tinyasr-src"
PATCHED = CACHE / "tinyasr-local"
TARGET = CACHE / "tinyasr-target"
RUNTIME = CACHE / "tinyasr-runtime"
MANIFEST = ROOT / "native/tinyasr/Cargo.toml"
REVISION = "8bdecc4d2bdd3eb53f3c7961372f8b102ea86dd0"
MODEL_REVISION = "fd84d0d9d53869464859e521b7e783ddae89f056"
REPOSITORY = "https://github.com/dkaraush/tinyasr.git"
MODEL_URL = "https://huggingface.co/TelegramMessenger/TinyASR/resolve/" + MODEL_REVISION + "/models/"
SILERO_LICENSE = ("https://raw.githubusercontent.com/snakers4/silero-vad/"
                  "446da2ad95fc90d67a3b12e12ea3f5410b9b3ec4/LICENSE",
                  "2e63e9a38b6e8fc0c7bc37ce174caca1862870856c6daf5697cfb785e925520b")
ASSETS = {
    "silero_vad.onnx.gz": "4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13",
    "tinylid.bin.gz": "40237963d6012b31ac8a62a3efe887f0a1a1a07ed6dd99bf0b3e48b739029876",
}
ARCHITECTURES = {
    "arm64": ("aarch64-unknown-linux-musl", ""),
    "armv7": ("armv7-unknown-linux-musleabihf", " -C target-feature=+neon"),
}


def prepare_source():
    if not SOURCE.exists():
        SOURCE.mkdir(parents=True)
        subprocess.run(["git", "init", str(SOURCE)], check=True)
        subprocess.run(["git", "-C", str(SOURCE), "remote", "add", "origin", REPOSITORY], check=True)
        subprocess.run(["git", "-C", str(SOURCE), "sparse-checkout", "set", "src", "include"], check=True)
        subprocess.run(["git", "-C", str(SOURCE), "fetch", "--depth", "1", "--filter=blob:none",
                        "origin", REVISION], check=True)
        subprocess.run(["git", "-C", str(SOURCE), "checkout", "--detach", REVISION], check=True)
    if (SOURCE / ".git").exists():
        head = subprocess.check_output(["git", "-C", str(SOURCE), "rev-parse", "HEAD"], text=True).strip()
        if head != REVISION:
            raise RuntimeError("Cached TinyASR source is at the wrong revision")
        status = subprocess.check_output(["git", "-C", str(SOURCE), "status", "--porcelain",
                                          "--untracked-files=no"], text=True)
        if status:
            raise RuntimeError("Cached TinyASR source has local changes")
    elif not (SOURCE / "Cargo.toml").is_file():
        raise RuntimeError("Missing TinyASR source")
    # Keep the pinned checkout pristine. Normalize Git for Windows line endings
    # before applying the same patch on the build host and from the source tar.
    PATCHED.mkdir(exist_ok=True)
    shutil.copyfile(SOURCE / "Cargo.toml", PATCHED / "Cargo.toml")
    for path in (SOURCE / "src").rglob("*.rs"):
        dest = PATCHED / path.relative_to(SOURCE)
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(path.read_bytes().replace(b"\r\n", b"\n"))
    subprocess.run(["patch", "--batch", "--fuzz=0", "-p1", "-i",
                    str(MANIFEST.parent / "search.patch")], cwd=PATCHED, check=True)


def download_verified(file, url, digest):
    if not file.exists():
        file.parent.mkdir(parents=True, exist_ok=True)
        temporary = file.with_suffix(".tmp")
        with urllib.request.urlopen(url) as response, temporary.open("wb") as output:
            shutil.copyfileobj(response, output)
        temporary.replace(file)
    if hashlib.sha256(file.read_bytes()).hexdigest() != digest:
        raise RuntimeError("TinyASR asset checksum mismatch: " + file.name)
    return file


def prepare_assets():
    directory = RUNTIME / "share/tinyasr"
    directory.mkdir(parents=True, exist_ok=True)
    for name, digest in ASSETS.items():
        archive = download_verified(CACHE / "tinyasr-assets/models" / name, MODEL_URL + name, digest)
        with gzip.open(archive, "rb") as source, (directory / archive.stem).open("wb") as file:
            shutil.copyfileobj(source, file)
    return directory


def compile_engine(variant, target, features):
    env = os.environ.copy()
    prefix = "CARGO_TARGET_" + target.replace("-", "_").upper()
    env[prefix + "_LINKER"] = "rust-lld"
    env[prefix + "_RUSTFLAGS"] = "-C linker-flavor=ld.lld -C link-self-contained=yes" + features
    env["CARGO_TARGET_DIR"] = str(TARGET)
    subprocess.run(["cargo", "build", "--release", "--locked", "--jobs", "3",
                    "--target", target, "--manifest-path", str(MANIFEST)], env=env, check=True)
    binary = RUNTIME / "bin" / ("lvengine-tinyasr-" + variant)
    binary.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(TARGET / target / "release/lvengine-tinyasr", binary)
    return binary


def runtime_files():
    prepare_source()
    assets = prepare_assets()
    files = [("bin/lvengine-tinyasr", (ROOT / "native/lvengine-tinyasr.sh").read_bytes().replace(b"\r\n", b"\n"), 0o755)]
    files.extend(("licences/tinyasr-" + name, (SOURCE / name).read_bytes(), 0o644)
                 for name in ("LICENSE", "LICENSE-EXCEPTION.md"))
    silero_license = download_verified(CACHE / "tinyasr-assets/silero-LICENSE", *SILERO_LICENSE)
    files.append(("licences/silero-vad-LICENSE", silero_license.read_bytes(), 0o644))
    sysroot = Path(subprocess.check_output(["rustc", "--print", "sysroot"], text=True).strip())
    rust_docs = sysroot / "share/doc/rust"
    copyright = rust_docs / "COPYRIGHT-library.html"
    if copyright.is_file():
        files.append(("licences/rust-COPYRIGHT-library.html", copyright.read_bytes(), 0o644))
        files.extend(("licences/rust-licences/" + p.name, p.read_bytes(), 0o644)
                     for p in sorted((rust_docs / "licenses").glob("*.txt")))
    files.extend(("share/tinyasr/" + p.name, p.read_bytes(), 0o644) for p in sorted(assets.iterdir()) if p.is_file())
    for variant, (target, features) in ARCHITECTURES.items():
        binary = compile_engine(variant, target, features)
        files.append(("bin/" + binary.name, binary.read_bytes(), 0o755))
    return files


def copy_source(destination):
    """Provide the pinned source snapshot, wrapper, lockfile and build recipe for the GPL executable."""
    destination.mkdir(parents=True, exist_ok=True)
    with tarfile.open(destination / ("tinyasr-" + REVISION[:12] + "-source.tar.gz"), "w:gz") as archive:
        for item in ("Cargo.toml", "LICENSE", "LICENSE-EXCEPTION.md", "README.md", "src", "include"):
            archive.add(SOURCE / item, arcname=".cache/tinyasr-src/" + item)
        for item in ("Cargo.toml", "Cargo.lock", "src", "search.patch"):
            archive.add(MANIFEST.parent / item, arcname="native/tinyasr/" + item)
        for item in ("tools/tinyasr_build.py", "tools/build.py", "native/lvengine-tinyasr.sh"):
            archive.add(ROOT / item, arcname=item)


if __name__ == "__main__":
    runtime_files()
