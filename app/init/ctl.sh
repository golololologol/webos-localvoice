#!/bin/sh
# Local Voice control, run as root through the Homebrew Channel's exec. Each command prints one
# line of JSON.
#   ctl.sh status    what is on and whether it runs
#   ctl.sh enable    remember it, start it now and at every boot
#   ctl.sh disable   stop it, forget it, and give LG's service back
#   ctl.sh start     start if enabled
#   ctl.sh stop      give LG's service back, for now
#   ctl.sh heard     the last phrase, for the card, once
#   ctl.sh typed     the last phrase, for this app's page, once
#   ctl.sh tune      let the next phrase set the speech level
#   ctl.sh tuned     how that went, once
#   ctl.sh untune    withdraw a tune that has not happened yet
#   ctl.sh speech N  set the speech level by hand
#   ctl.sh button M  how the remote's button works: none, hold or click
#   ctl.sh words W   whether the card shows the words heard: on or off
#   ctl.sh toasts T  whether messages may show as toasts: on or off (the default)
#   ctl.sh captions C whether spoken words are shown above the orb: on or off (the default)
#   ctl.sh engine P  performance: always (the default) keeps the model loaded, demand loads it
#                    when the button is pressed and unloads it when unused
#   ctl.sh models C  speech models: see service/models.js
#   ctl.sh debug on  log each phrase, words included, to $RUN/log.txt
#   ctl.sh debug off stop, and delete the log
#   ctl.sh info      local diagnostics for the TV, firmware and app versions
#
# The swap survives only until a reboot: a bind mount hides LG's program and the running service
# takes its name. Nothing in the system's folders is changed.
HERE=$(cd "$(dirname "$(realpath "$0")")" && pwd)
APP=$(dirname "$HERE")
RUN=/tmp/localvoice
CONF=/var/lib/webosbrew/localvoice.conf
SPEECH=/var/lib/webosbrew/localvoice.speech
BUTTON=/var/lib/webosbrew/localvoice.button
MODEL=/var/lib/webosbrew/localvoice.model
DEBUG=/var/lib/webosbrew/localvoice.debug
LINK=/var/lib/webosbrew/init.d/60-localvoice
EARLY_LINK=/var/lib/webosbrew/init.d/39-localvoice
WORDS=/var/lib/webosbrew/localvoice.nowords
TOASTS=/var/lib/webosbrew/localvoice.toasts
CAPTIONS=/var/lib/webosbrew/localvoice.captions
ENGINE=/var/lib/webosbrew/localvoice.engine
EXE=/usr/sbin/voiceconductor
HIDRAW_SERVICE=/usr/share/luna-service2/services.d/com.webos.service.voiceinput.hidraw.service
UNIT=voiceconductor.service
CARD=com.haywire.localvoice.card
NAME=com.webos.service.voiceconductor
MOUNTS=/proc/self/mountinfo
# lifesgoodwithoutspying stubs voiceinput, which supplies the microphone, while its Voice switch is
# on, and answers for this service's name with a stand-in. This app asks to keep the microphone
# processes available and claim the name from the stand-in. Each exception counts only once
# the user turns it on in lifesgoodwithoutspying's Exceptions tab and applies; until then the
# microphone stays off. It is asked to apply after each change.
ID=com.haywire.localvoice
LGWS_EXCEPT=/var/lib/webosbrew/lifesgoodwithoutspying.exceptions.d/$ID
LGWS_OLD_KEEP=/var/lib/webosbrew/lifesgoodwithoutspying.keep.d/$ID
LGWS_APPLIED=/var/lib/webosbrew/lifesgoodwithoutspying.conf-applied
LGWS_CONF=/var/lib/webosbrew/lifesgoodwithoutspying.conf
LGWS_CTL=/media/developer/apps/usr/palm/applications/ooo.lew.lifesgoodwithoutspying/init/nospy-ctl.sh
LGWS_LINK=/var/lib/webosbrew/init.d/50-lifesgoodwithoutspying
# The claim holds the pid of this service, its start time and this app's id, so that a pid reused
# after it exits claims nothing. LG's program stays hidden either way.
CLAIM=/tmp/lifesgoodwithoutspying.claim.$NAME
STANDIN=/tmp/lifesgoodwithoutspying.answer.$NAME.pid
export NODE_PATH=/usr/lib/nodejs

json() { printf '{"ok":%s,"enabled":%s,"running":%s,"blocked":%s,"speech":%s,"button":"%s","model":"%s","debug":%s,"words":%s,"toasts":%s,"captions":%s,"engine":"%s",%s,"free_mb":%s,"need_mb":%s,"error":"%s"}\n' "$1" "$(enabled_json)" "$(running_json)" "$(blocked_json)" "$(speech_json)" "$(button_json)" "$(model_json)" "$(debug_json)" "$(words_json)" "$(toasts_json)" "$(captions_json)" "$(engine_json)" "$(engine_memory)" "$(free_mb)" "$(need_mb)" "$2"; }
engine_json() { [ "$(cat "$ENGINE" 2>/dev/null)" = demand ] && echo demand || echo always; }
# Take a single snapshot. Resident pages alone can be misleading after
# standby, and a process still loading is not a ready speech model.
engine_memory() {
    flag=loaded
    pidfile="$RUN/engine.pid"
    if [ ! -s "$pidfile" ]; then
        flag=loading
        pidfile="$RUN/engine-loading"
    fi
    p=$(cat "$pidfile" 2>/dev/null)
    case "$p" in ''|*[!0-9]*) p= ;; esac
    if [ -n "$p" ] && grep -qs lvengine "/proc/$p/cmdline"; then
        awk -v flag="$flag" '
            /^VmRSS:/ { ram = int($2 / 1024) }
            /^VmSwap:/ { swap = int($2 / 1024) }
            END {
                ready = flag == "loaded"
                printf "\"loaded\":%s,\"loading\":%s,\"engine_mb\":%d,\"engine_swap_mb\":%d,\"loading_mb\":%d", \
                    ready ? "true" : "false", ready ? "false" : "true", ready ? ram : 0, swap, ready ? 0 : ram
            }' "/proc/$p/status" 2>/dev/null && return
    fi
    printf '"loaded":false,"loading":false,"engine_mb":0,"engine_swap_mb":0,"loading_mb":0'
}
# What the model needed when it last could not load for lack of memory, or 0.
need_mb() { awk '{ print $2 + 0; f = 1 } END { if (!f) print 0 }' "$RUN/low-memory" 2>/dev/null || echo 0; }
free_mb() { awk '/^MemAvailable:/ { printf "%d", $2 / 1024 }' /proc/meminfo; }
total_mb() { awk '/^MemTotal:/ { printf "%d", $2 / 1024 }' /proc/meminfo; }
# Read progress without starting a Node process every time. As models.js does,
# report a worker that stopped as failed, so the model card offers a retry.
model_job_json() {
    job=$(cat "$RUN/model-job" 2>/dev/null) || { echo null; return; }
    case "$job" in '{'*'}') ;; *) echo null; return ;; esac
    case "$job" in
        *'"state":"downloading"'*|*'"state":"checking"'*|*'"state":"unpacking"'*) ;;
        *) printf '%s' "$job"; return ;;
    esac
    job_pid=$(printf '%s' "$job" | sed -n 's/.*"pid":\([0-9][0-9]*\).*/\1/p')
    job_id=$(printf '%s' "$job" | sed -n 's/.*"id":"\([a-z0-9._-][a-z0-9._-]*\)".*/\1/p')
    if [ -n "$job_pid" ] && [ "$job_pid" -gt 1 ] && [ -n "$job_id" ] && kill -0 "$job_pid" 2>/dev/null; then
        case " $(tr '\000' ' ' 2>/dev/null < "/proc/$job_pid/cmdline") " in
            *" $APP/service/models.js worker $job_id "*) printf '%s' "$job"; return ;;
        esac
    fi
    if [ -z "$job_id" ]; then echo null; return; fi
    if [ "$(cat "$RUN/model-job.cancel" 2>/dev/null)" = "$job_pid $job_id" ]; then
        printf '{"id":"%s","state":"cancelled"}' "$job_id"
    else
        printf '{"id":"%s","state":"failed","error":"The download stopped unexpectedly"}' "$job_id"
    fi
}
toasts_json() { [ -f "$TOASTS" ] && echo true || echo false; }
captions_json() { [ -f "$CAPTIONS" ] && echo true || echo false; }
words_json() { [ -f "$WORDS" ] && echo false || echo true; }
debug_json() { [ -f "$DEBUG" ] && echo true || echo false; }
model_json() { cat "$RUN/engine-model" 2>/dev/null; }
button_json() { [ -s "$BUTTON" ] && cat "$BUTTON" || echo hold; }
speech_json() { [ -s "$SPEECH" ] && cat "$SPEECH" || echo 150; }
is_enabled() { grep -q '^enabled=1$' "$CONF" 2>/dev/null; }
enabled_json() { is_enabled && echo true || echo false; }
node_pid() {
    [ -f "$RUN/node.pid" ] || return 1
    node_id=$(cat "$RUN/node.pid")
    case "$node_id" in ''|*[!0-9]*) return 1 ;; esac
    expected=$(cat "$RUN/node.start" 2>/dev/null)
    if [ -n "$expected" ] && [ "$(start_time "$node_id")" != "$expected" ]; then
        return 1
    fi
    case " $(tr '\000' ' ' 2>/dev/null < "/proc/$node_id/cmdline") " in
        *" $APP/service/standin.js "*) echo "$node_id"; return 0 ;;
    esac
    return 1
}
pid_running() { node_pid >/dev/null; }
running_json() { pid_running && echo true || echo false; }
registration_error() {
    [ -s "$RUN/registration-failed" ] || return 0
    owner=$(node_pid) || return 0
    if [ "$owner" = "$(cat "$RUN/registration-failed" 2>/dev/null)" ]; then
        echo "Waiting for the webOS voice service. Check whether another voice app is using it."
    fi
}
# lifesgoodwithoutspying's Voice toggle stubs voiceinput too, and without it there is no mic,
# unless the user allows this app's exception for it there. That is the user's choice
# to make there: this only reads the result.
blocked_process() {
    # Some TVs have a separate HID capture service. The privacy app can also
    # mount its stub over a jailed copy or a binary under /usr/bin.
    for mic in voiceinput voiceinput_hidraw; do
        [ "$mic" = voiceinput ] || [ -f "$HIDRAW_SERVICE" ] || continue
        if awk -v mic="$mic" '
            BEGIN { service = mic == "voiceinput" ? mic : "voiceinput[.]hidraw" }
            $5 ~ "/usr/s?bin/" mic "$" ||
            $4 ~ "/lifesgoodwithoutspying[.]services/com[.]webos[.]service[.]" service "[.]service$" { found = 1 }
            END { exit !found }
        ' "$MOUNTS"; then
            echo "$mic"
            return 0
        fi
    done
    return 1
}
is_blocked() { blocked_process >/dev/null; }
blocked_json() { is_blocked && echo true || echo false; }

# What is bound over LG's program, oldest first. lifesgoodwithoutspying may bind there too.
stack() { awk -v p="$EXE" '$5 == p { print $4 }' "$MOUNTS"; }
ours_on_top() {
    case "$(stack | tail -n 1)" in
        */localvoice/stub) return 0 ;;
    esac
    return 1
}
ours_below() { ! ours_on_top && stack | grep -q '/localvoice/stub$'; }

hide_lg() {
    # Anyone's stub hides it. Never bind over theirs: they could not then clear their own.
    [ -n "$(stack)" ] && return 0
    printf '#!/bin/sh\nexit 0\n' > "$RUN/stub"
    chmod 755 "$RUN/stub"
    # The hub starts the service on demand, so the real program must be hidden before it stops.
    mount --bind "$RUN/stub" "$EXE" || return 1
    systemctl --no-block stop "$UNIT"
    n=0
    while pidof voiceconductor >/dev/null 2>&1 && [ "$n" -lt 12 ]; do
        sleep 1
        n=$((n + 1))
    done
    p=$(pidof voiceconductor)
    [ -n "$p" ] && kill $p
    return 0
}
# Takes off our stub and nothing else. Another stub means someone still wants LG's service off,
# so it stays and the service is not started.
give_back() {
    n=0
    while ours_on_top && [ "$n" -lt 5 ]; do
        umount "$EXE" 2>/dev/null || umount -l "$EXE" 2>/dev/null
        n=$((n + 1))
    done
    [ -z "$(stack)" ] && systemctl --no-block start "$UNIT"
}
# Process $1's start time, in clock ticks since boot: field 22 of its stat, counted from the last
# ")" as the name can hold spaces.
start_time() { sed 's/.*) //' "/proc/$1/stat" 2>/dev/null | cut -d' ' -f20; }
# The Homebrew Channel uses flock at boot. Serialize changes to the service,
# including a supervisor restarting its child, and never let a child inherit the lock.
control_lock() {
    umask 077
    mkdir -p "$RUN" && chmod 700 "$RUN" || return 1
    exec 9>"$RUN/control.lock"
    flock -x 9
}
control_unlock() { exec 9>&-; }
read_supervisor() {
    [ -s "$RUN/supervisor" ] && read -r supervisor_id supervisor_start 2>/dev/null < "$RUN/supervisor"
}
supervisor_running() {
    read_supervisor || return 1
    case "$supervisor_id" in ''|*[!0-9]*) return 1 ;; esac
    [ -n "$supervisor_start" ] && [ "$(start_time "$supervisor_id")" = "$supervisor_start" ]
}
supervisor_owns() {
    read_supervisor && [ "$supervisor_id" = "$1" ] && [ "$supervisor_start" = "$2" ] && is_enabled
}
# Exit 0 if the user allowed this app's exception $1 (keep:voiceinput or claim:<service>) in
# lifesgoodwithoutspying, and applied it.
lgws_setting() { awk -v k="$2" 'index($0, k "=") == 1 { v = substr($0, length(k) + 2) } END { print v }' "$1" 2>/dev/null; }
lgws_allows() { [ "$(lgws_setting "$LGWS_APPLIED" "exception.$ID:$1")" = on ]; }
# At early boot the privacy app has not installed its stubs yet. Check its saved boot settings
# as well as the last applied ones rather than relying on the absence of a stub. Its default
# is to stop voice, with individual, opt-in exceptions for both the microphone and the claim.
lgws_boot_allows() {
    [ "$(lgws_setting "$1" voice.stop)" = off ] && return 0
    for ex in "keep:voiceinput" "claim:$NAME" "keep:voiceinput_hidraw"; do
        [ "$ex" != keep:voiceinput_hidraw ] || [ -f "$HIDRAW_SERVICE" ] || continue
        grep -qxF "${ex%:*} ${ex#*:}" "$LGWS_EXCEPT" 2>/dev/null || return 1
        [ "$(lgws_setting "$1" "exception.$ID:$ex")" = on ] || return 1
    done
}
boot_allowed() {
    [ ! -e "$LGWS_LINK" ] && [ ! -L "$LGWS_LINK" ] && return 0
    lgws_boot_allows "$LGWS_APPLIED" || return 1
    [ "$1" != boot-early ] || lgws_boot_allows "$LGWS_CONF"
}
# lifesgoodwithoutspying's stand-in pid, if it is answering for this name.
standin_pid() {
    [ -f "$STANDIN" ] || return 1
    p=$(cat "$STANDIN")
    case " $(tr '\000' ' ' 2>/dev/null < "/proc/$p/cmdline") " in
        *"/nospy-luna-stub.js "*) echo "$p"; return 0 ;;
    esac
    return 1
}
name_unavailable() { standin_pid >/dev/null && ! lgws_allows "claim:$NAME"; }
claim_name() {
    echo "$1 $(start_time "$1") $ID" > "$CLAIM"
    lgws_allows "claim:$NAME" || return 0
    p=$(standin_pid) && kill -KILL "$p"
}
# A window's type is fixed per app and a package holds one app, so the card ships as a package
# inside this one. Without it the service falls back to toasts.
card_call() {
    luna-send -i "luna://com.webos.appInstallService/dev/$1" "$2" >/dev/null 2>&1 &
    p=$!
    sleep 10
    kill "$p" 2>/dev/null
}
# Applies lifesgoodwithoutspying's settings, if it is installed and turned on. It runs as a job of
# its own and returns at once.
lgws_apply() {
    [ -L "$LGWS_LINK" ] && [ -f "$LGWS_CTL" ] && sh "$LGWS_CTL" apply >/dev/null 2>&1 9>&-
}
register() {
    mkdir -p "$(dirname "$LGWS_EXCEPT")"
    {
        printf 'keep voiceinput\nclaim %s\n' "$NAME"
        if [ -f "$HIDRAW_SERVICE" ]; then
            printf 'keep voiceinput_hidraw\n'
        fi
    } > "$LGWS_EXCEPT"
    rm -f "$LGWS_OLD_KEEP"
}
# Why the microphone is off, naming lifesgoodwithoutspying's setting when that is the reason.
blocked_reason() {
    mic=$(blocked_process)
    if [ -n "$mic" ] && [ -f "$LGWS_EXCEPT" ] && ! lgws_allows "keep:$mic"; then
        echo "the microphone service is turned off: allow Local Voice in lifesgoodwithoutspying's Exceptions tab"
    else
        echo "the microphone service is turned off"
    fi
}
install_card() {
    version=$(cat "$APP/card/version")
    info="$APP.card/appinfo.json"
    grep -Fqs "$version" "$info" && return
    # Only use a cold TopUI window on webOS 25 and newer. A rejected
    # package or unknown release keeps the original floating card.
    release=$(nyx-cmd OSInfo query webos_release 2>/dev/null)
    if [ "${release%%.*}" -ge 10 ] 2>/dev/null && [ -f "$APP/card/topui.ipk" ]; then
        card_call install "{\"id\":\"$CARD\",\"ipkUrl\":\"$APP/card/topui.ipk\",\"subscribe\":true}"
        grep -Fqs "$version" "$info" && return
    fi
    card_call install "{\"id\":\"$CARD\",\"ipkUrl\":\"$APP/card/card.ipk\",\"subscribe\":true}"
}
remove_card() { card_call remove "{\"id\":\"$CARD\",\"subscribe\":true}"; }
# Install/remove in the background, but in order. A delayed request follows the
# current enabled setting so an old install cannot undo a later disable.
sync_card() (
    trap '' HUP
    exec 8>"$RUN/card.lock"
    flock -x 8 || exit
    if is_enabled; then install_card; else remove_card; fi
)

# Each supervisor has its own PID and start time. Once stop revokes ownership, the old worker can
# finish waiting on its child but can no longer restart it or give back the service.
supervise() {
    trap '' HUP
    # $$ in a background subshell can name its parent. Read the actual PID.
    read -r self_id ignored < /proc/self/stat
    self_start=$(start_time "$self_id")
    fails=0
    while [ "$fails" -lt 5 ]; do
        control_lock || return
        if ! supervisor_owns "$self_id" "$self_start"; then
            control_unlock
            return
        fi
        began=$(cut -d. -f1 /proc/uptime)
        pid=
        # A stub cleared while this ran left LG's program able to start in the gap.
        if ! is_blocked && ! name_unavailable && hide_lg; then
            node "$APP/service/standin.js" </dev/null >>"$RUN/node.out" 2>&1 9>&- &
            pid=$!
            echo "$pid" > "$RUN/node.pid"
            start_time "$pid" > "$RUN/node.start"
            claim_name "$pid"
        fi
        control_unlock
        [ -n "$pid" ] && wait "$pid"
        [ $(($(cut -d. -f1 /proc/uptime) - began)) -ge 60 ] && fails=0 || fails=$((fails + 1))
        sleep 3
    done
    control_lock || return
    if supervisor_owns "$self_id" "$self_start"; then
        rm -f "$RUN/supervisor" "$RUN/node.pid" "$RUN/node.start" "$CLAIM"
        give_back
    fi
    control_unlock
}
install_boot_links() {
    for link in "$LINK" "$EARLY_LINK"; do
        [ "$(readlink "$link")" = "$HERE/boot.sh" ] || ln -sf "$HERE/boot.sh" "$link"
    done
}
needs_migration() {
    [ -e "${LV_MODELS:-/media/developer/localvoice}/base/encoder_model.ort" ] ||
        grep -qs '^[[:space:]]*base[[:space:]]*$' "${LV_CHOSEN:-$MODEL}"
}
boot_start() {
    is_enabled && [ ! -f "$RUN/boot-stopped" ] && boot_allowed "$1" || return
    start
}
start() {
    is_enabled || { json false "not enabled"; return; }
    # Also add the early hook when starting an installation upgraded from the single late hook.
    install_boot_links
    if supervisor_running || pid_running; then
        (control_unlock; sync_card) </dev/null >/dev/null 2>&1 &
        json true ""
        return
    fi
    if is_blocked; then
        json false "$(blocked_reason)"
        return
    fi
    # Its stand-in would hold the name this service needs.
    if name_unavailable; then
        json false "lifesgoodwithoutspying answers for voice: allow Local Voice in its Exceptions tab"
        return
    fi
    if ! hide_lg; then
        json false "could not hide LG's service"
        return
    fi
    rm -f "$RUN/keep"
    if needs_migration; then
        node "$APP/service/models.js" migrate >/dev/null 2>&1
    fi
    (control_unlock; sync_card) </dev/null >/dev/null 2>&1 &
    (control_unlock; supervise) </dev/null >/dev/null 2>&1 &
    child=$!
    printf '%s %s\n' "$child" "$(start_time "$child")" > "$RUN/supervisor"
    # The new worker waits on the control lock until this caller has recorded
    # ownership. Allow the node process to begin before returning the status.
    control_unlock
    n=0
    while supervisor_running && ! pid_running && [ "$n" -lt 3 ]; do
        sleep 1
        n=$((n + 1))
    done
    if pid_running || supervisor_running; then json true ""; else json false "the service did not start"; fi
}
stop() {
    touch "$RUN/boot-stopped"
    rm -f "$RUN/keep" "$RUN/supervisor"
    stopping=$(node_pid)
    if [ -n "$stopping" ]; then
        kill "$stopping" 2>/dev/null
        n=0
        while [ "$(node_pid)" = "$stopping" ] && [ "$n" -lt 4 ]; do
            sleep 1
            n=$((n + 1))
        done
        if [ "$(node_pid)" = "$stopping" ]; then
            kill -KILL "$stopping" 2>/dev/null
        fi
    fi
    rm -f "$RUN/node.pid" "$RUN/node.start" "$CLAIM"
    if ! ours_below; then
        give_back
        return
    fi
    # lifesgoodwithoutspying's stub is mounted on top of ours, so unmounting now would undo its
    # stub rather than ours. Wait for it to clear its own, unless this service starts again.
    (control_unlock; cleanup_stub) </dev/null >/dev/null 2>&1 &
}
cleanup_stub() {
    trap '' HUP
    while :; do
        control_lock || return
        if supervisor_running || pid_running; then
            control_unlock
            return
        fi
        if ! ours_below; then
            give_back
            control_unlock
            return
        fi
        control_unlock
        sleep 10
    done
}

case "$1" in
    status) json true "$(registration_error)" ;;
    info)
        sys=$(luna-send -n 1 luna://com.webos.service.tv.systemproperty/getSystemInfo '{"keys":["modelName","firmwareVersion","sdkVersion"]}' 2>/dev/null | tail -n 1)
        case "$sys" in "{"*) ;; *) sys='{}' ;; esac
        release=$(nyx-cmd OSInfo query webos_release 2>/dev/null | tr -cd '0-9.')
        version=$(sed -n 's/.*"version": *"\([0-9.]*\)".*/\1/p' "$APP/appinfo.json")
        printf '{"system":%s,"webos":"%s","version":"%s"}\n' "$sys" "$release" "$version"
        ;;
    heard|typed|tuned)
        cat "$RUN/$1" 2>/dev/null || echo '{}'
        echo
        rm -f "$RUN/$1"
        ;;
    tune)
        mkdir -p "$RUN"
        rm -f "$RUN/tuned"
        touch "$RUN/tune"
        json true ""
        ;;
    untune)
        rm -f "$RUN/tune" "$RUN/tuned"
        json true ""
        ;;
    speech)
        case "$2" in
            ''|*[!0-9]*) json false "not a number" ;;
            *) echo "$2" > "$SPEECH"; json true "" ;;
        esac
        ;;
    button)
        case "$2" in
            none|hold|click) echo "$2" > "$BUTTON"; json true "" ;;
            *) json false "not a button mode" ;;
        esac
        ;;
    engine)
        case "$2" in
            always) rm -f "$ENGINE" ;;
            demand) echo demand > "$ENGINE" ;;
            *) json false "always or demand"; exit 0 ;;
        esac
        pid_running && kill -USR1 "$(cat "$RUN/node.pid")"
        json true ""
        ;;
    toasts)
        case "$2" in
            on) touch "$TOASTS"; json true "" ;;
            off) rm -f "$TOASTS"; json true "" ;;
            *) json false "on or off" ;;
        esac
        ;;
    captions)
        case "$2" in
            on) touch "$CAPTIONS" && json true "" || json false "could not enable captions" ;;
            off) rm -f "$CAPTIONS" && json true "" || json false "could not disable captions" ;;
            *) json false "on or off" ;;
        esac
        ;;
    words)
        case "$2" in
            on) rm -f "$WORDS"; json true "" ;;
            off) touch "$WORDS"; json true "" ;;
            *) json false "on or off" ;;
        esac
        ;;
    # Node takes over 2 s to start on the TV, too long to poll, so progress is read from here.
    debug)
        case "$2" in
            on) touch "$DEBUG"; json true "" ;;
            off) rm -f "$DEBUG" "$RUN/log.txt" "$RUN/log.txt.old"; json true "" ;;
            *) json false "on or off" ;;
        esac
        ;;
    modelstate)
        # Also what the panel's bars show: the disk models go on, the TV's memory, and how far a
        # model has loaded.
        disk=$(df -m /media/developer | awk 'END { print $(NF - 4), $(NF - 3), $(NF - 2) }')
        set -- $disk
        printf '{"free":%s,"chosen":"%s","running":"%s","job":%s,"disk_total":%s,"disk_used":%s,"mem_total":%s,"mem_free":%s,%s}\n' \
            "$3" "$(cat "$MODEL" 2>/dev/null)" "$(cat "$RUN/engine-model" 2>/dev/null)" \
            "$(model_job_json)" "$1" "$2" "$(total_mb)" "$(free_mb)" \
            "$(engine_memory)"
        ;;
    models)
        mkdir -p "$RUN"
        shift
        node "$APP/service/models.js" "$@"
        ;;
    start)
        if control_lock; then
            rm -f "$RUN/boot-stopped"
            start
        else
            json false "could not lock the service"
        fi
        ;;
    boot-early|boot-late)
        if control_lock; then boot_start "$1"; fi
        ;;
    stop)
        if ! control_lock; then json false "could not lock the service"; exit 1; fi
        stop
        json true ""
        ;;
    enable)
        if ! control_lock; then json false "could not lock the service"; exit 1; fi
        echo enabled=1 > "$CONF"
        rm -f "$RUN/boot-stopped"
        install_boot_links
        register
        # lifesgoodwithoutspying has the microphone stubbed: start once its apply gives it back.
        if is_blocked && lgws_apply; then
            (
                control_unlock
                trap '' HUP
                n=0
                while is_enabled && is_blocked && [ "$n" -lt 90 ]; do
                    sleep 2
                    n=$((n + 2))
                done
                # The command locks and rechecks enabled, even if a disable
                # arrives between this check and the attempted start.
                is_enabled && sh "$HERE/ctl.sh" start
            ) </dev/null >/dev/null 2>&1 &
            json true ""
        else
            start
        fi
        ;;
    disable)
        if ! control_lock; then json false "could not lock the service"; exit 1; fi
        rm -f "$CONF" "$LINK" "$EARLY_LINK" "$LGWS_EXCEPT" "$LGWS_OLD_KEEP"
        stop
        # So that lifesgoodwithoutspying stubs the microphone again.
        lgws_apply
        (control_unlock; sync_card) </dev/null >/dev/null 2>&1 &
        json true ""
        ;;
    *)
        echo "usage: $0 status | enable | disable | start | stop | heard | typed | tune | tuned | untune | speech N | button M | words W | toasts T | captions C | engine P | models C | modelstate | debug on|off" >&2
        exit 2
        ;;
esac
