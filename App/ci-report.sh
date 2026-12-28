# Puts measurements and problems from an xcodebuild log where they can be read without opening the log.
grep -hoE 'REPORT .*' "$1" | sort -u | sed 's/^/::notice::/'
problems=$(grep -E 'error:|✘|recorded an issue|\*\* .* FAILED' "$1" | sort -u | head -30 | cut -c1-400 | sed 's/%/%25/g' | awk '{printf "%s%%0A", $0}')
if [ -n "$problems" ]; then echo "::warning title=Problems::$problems"; fi
exit 0
