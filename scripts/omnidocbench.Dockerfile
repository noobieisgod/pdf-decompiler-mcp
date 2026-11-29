FROM ubuntu:22.04@sha256:b682e31336cc8e0a73ed91ab32b7a95e32591c5ff09994490a20accf9b3600f9

ENV DEBIAN_FRONTEND=noninteractive \
    PATH=/usr/local/texlive/2025/bin/x86_64-linux:$PATH \
    OPENBLAS_NUM_THREADS=1 \
    OMP_NUM_THREADS=1

RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential ca-certificates curl ghostscript libfontconfig1-dev libgs-dev \
    libjpeg-dev libltdl-dev libpng-dev perl pkg-config python3-venv xz-utils \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /opt/omnidocbench
RUN set -eux; \
    curl --fail --silent --show-error --location --retry 3 \
      https://codeload.github.com/opendatalab/OmniDocBench/tar.gz/baf13e5a009cb3bc7400ab7891b6a05d7fd330b7 -o /tmp/eval.tar.gz; \
    echo '08e3ed5f45085cc67fab0c8a43bee317313dc56ea99cc3bbf25f62d0ea0692b2  /tmp/eval.tar.gz' | sha256sum -c; \
    tar xzf /tmp/eval.tar.gz --strip-components=1; rm /tmp/eval.tar.gz; \
    python3 -m venv /opt/scorer-venv; \
    /opt/scorer-venv/bin/python3 -m pip install --no-cache-dir 'pip==26.0.1' 'setuptools==82.0.1' 'wheel==0.46.3'; \
    /opt/scorer-venv/bin/python3 -m pip install --no-cache-dir --no-build-isolation . 'pytest==8.3.5'; \
    /opt/scorer-venv/bin/python3 -m pip check; \
    /opt/scorer-venv/bin/python3 -c "from importlib.metadata import version; from src.core.registry import load_default_registrations; assert version('omnidocbench-eval') == '1.6.0'; load_default_registrations()"; \
    /opt/scorer-venv/bin/python3 -m pip freeze > /opt/scorer-packages.txt
ENV PATH=/opt/scorer-venv/bin:$PATH

RUN set -eux; \
    cd /tmp; \
    curl --fail --silent --show-error --location --retry 3 \
      https://codeload.github.com/ImageMagick/ImageMagick/tar.gz/refs/tags/7.1.1-47 -o magick.tar.gz; \
    echo '818e21a248986f15a6ba0221ab3ccbaed3d3abee4a6feb4609c6f2432a30d7ed  magick.tar.gz' | sha256sum -c; \
    tar xzf magick.tar.gz; \
    cd ImageMagick-7.1.1-47; \
    ./configure --with-modules --enable-shared --with-gslib --without-perl --disable-docs; \
    make -j"$(nproc)" && make install && ldconfig; \
    sed -i 's/rights="none" pattern="PDF"/rights="read|write" pattern="PDF"/g' /usr/local/etc/ImageMagick-7/policy.xml; \
    cd /; rm -rf /tmp/ImageMagick-7.1.1-47 /tmp/magick.tar.gz

RUN set -eux; \
    cd /tmp; \
    tex_repo=https://ftp.math.utah.edu/pub/tex/historic/systems/texlive/2025/tlnet-final; \
    curl --fail --silent --show-error --location --retry 3 "$tex_repo/install-tl-unx.tar.gz" -o texlive.tar.gz; \
    echo '311df9f1477fd90c520159d1feddc2d6270f010d8349d1f6bdb9461a93b48a5c  texlive.tar.gz' | sha256sum -c; \
    tar xzf texlive.tar.gz; \
    printf '%s\n' 'selected_scheme scheme-small' 'TEXDIR /usr/local/texlive/2025' \
      'tlpdbopt_install_docfiles 0' 'tlpdbopt_install_srcfiles 0' > texlive.profile; \
    perl install-tl-*/install-tl -profile texlive.profile -repository "$tex_repo"; \
    tlmgr install --repository "$tex_repo" cjk cjkutils arphic was multirow booktabs geometry xcolor; \
    kpsewhich CJK.sty && kpsewhich c70gkai.fd; \
    rm -rf /tmp/install-tl-* /tmp/texlive.tar.gz /tmp/texlive.profile
