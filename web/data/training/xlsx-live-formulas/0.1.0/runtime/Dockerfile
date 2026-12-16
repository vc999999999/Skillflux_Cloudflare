FROM debian:bookworm-slim@sha256:e67eeead736ff7bbe258ef088bff683635c561b1fcfefad0806c1df4ab49ce0e
ARG MIRROR=deb.debian.org
RUN sed -i "s|deb.debian.org|$MIRROR|g" /etc/apt/sources.list.d/debian.sources \
 && apt-get -o Acquire::Retries=3 update \
 && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
      python3 python3-openpyxl libreoffice-calc-nogui fonts-dejavu-core \
 && rm -rf /var/lib/apt/lists/*
RUN rmdir /tmp && ln -s /state/tmp /tmp \
 && groupadd --gid 10001 worker \
 && useradd --uid 10001 --gid 10001 --home-dir /state/home --no-create-home worker
ENV LANG=C.UTF-8 TZ=UTC HOME=/state/home TMPDIR=/state/tmp PYTHONDONTWRITEBYTECODE=1
WORKDIR /state/work
USER 10001:10001
CMD ["sleep", "infinity"]
