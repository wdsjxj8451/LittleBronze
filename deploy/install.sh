#!/usr/bin/env bash
set -euo pipefail
umask 022
cd -- "$(dirname -- "$0")/.."

app=/opt/littlebronze
unit=/etc/systemd/system/littlebronze.service
config=/etc/littlebronze.env
mode=${1:---install}

case "$mode" in
    --check) base=/tmp ;;
    --install|--update|--sync-env)
        if [[ $EUID != 0 || ! -d /run/systemd/system ]]; then
            echo '请在使用 systemd 的 Debian 上以 root 权限运行。' >&2
            exit 1
        fi
        base=/opt
        mkdir -p "$base"
        exec 9>/run/lock/littlebronze-install.lock
        flock -n 9 || { echo '另一个安装进程正在运行。' >&2; exit 1; }
        if [[ $mode == --sync-env ]]; then
            "$app/node" deploy/sync-env.js "$config"
            echo "请在 $config 核对 API 地址和模型，保存后执行 systemctl restart littlebronze"
            exit 0
        fi
        if [[ $mode == --install && ( -e $app || -e $unit ) ]]; then
            echo '检测到已有安装。升级请使用 --update。' >&2
            exit 1
        fi
        if [[ $mode == --update ]]; then
            if [[ ! -f $app/src/index.js || ! -f $config ]] || ! cmp -s deploy/littlebronze.service "$unit"; then
                echo '请先核对已有程序、配置和服务文件。服务文件有差异时需手动合并。' >&2
                exit 1
            fi
        fi
        ;;
    *) echo '用法 bash deploy/install.sh [--check|--install|--update|--sync-env]' >&2; exit 2 ;;
esac

case "$(uname -m)" in
    x86_64)
        arch=x64
        checksum=e18f625c59096773a08eabc889e41a9b44a265478ca3ad36441b66f8216dde17 ;;
    aarch64|arm64)
        arch=arm64
        checksum=1d72b6c0f94bed300f455af7a57c373b1b899cf6768c51176b336a200db5de31 ;;
    *) echo '仅支持 Linux x86_64 或 ARM64。' >&2; exit 1 ;;
esac

# 在临时目录内下载并校验 Node，npm 只用于安装锁定的依赖。
stage=$(mktemp -d "$base/littlebronze-install.XXXXXXXX")
trap 'rm -rf -- "$stage"' EXIT
version=v24.24.0
release="node-$version-linux-$arch"
curl -fsSL --retry 2 --connect-timeout 15 --max-time 300 \
    "https://nodejs.org/dist/$version/$release.tar.xz" -o "$stage/node.tar.xz"
printf '%s  %s\n' "$checksum" "$stage/node.tar.xz" | sha256sum -c -
tar -xJf "$stage/node.tar.xz" --no-same-owner -C "$stage" \
    "$release/bin/node" "$release/lib/node_modules/npm"
mkdir "$stage/app"
cp -R src test package.json package-lock.json "$stage/app/"
mv "$stage/$release/bin/node" "$stage/app/node"
(
    cd "$stage/app"
    ./node "$stage/$release/lib/node_modules/npm/bin/npm-cli.js" ci \
        --ignore-scripts --omit=dev --no-audit --no-fund --cache "$stage/cache"
    chmod -R a+rX .
    if [[ $EUID == 0 ]]; then
        chmod 711 "$stage"
        runuser -u nobody -- ./node --test
    else
        ./node --test
    fi
)

if [[ $mode == --check ]]; then
    echo 'Node、依赖和模拟测试通过。'
    exit 0
fi

if [[ -f $config ]]; then
    "$stage/app/node" deploy/sync-env.js "$config"
else
    install -m 600 .env.example "$config"
fi

if [[ $mode == --update ]]; then
    backup="$app.backup-$(date -u +%Y%m%d%H%M%S)"
    [[ ! -e $backup ]] || exit 1
    systemctl stop littlebronze
    if ! mv -T "$app" "$backup"; then
        systemctl start littlebronze
        exit 1
    fi
    if ! mv -T "$stage/app" "$app"; then
        mv -T "$backup" "$app"
        systemctl start littlebronze
        exit 1
    fi
    echo "旧版备份在 $backup"
    systemctl start littlebronze
    echo "自建 API 请核对 $config 中的 DEEPSEEK_BASE_URL、OPENAI_BASE_URL 和模型名称。"
    exit 0
fi

install -m 644 deploy/littlebronze.service "$unit"
if ! mv -T "$stage/app" "$app"; then
    rm -f -- "$unit"
    exit 1
fi
systemctl daemon-reload
echo '请编辑 /etc/littlebronze.env，再执行 systemctl enable --now littlebronze'
