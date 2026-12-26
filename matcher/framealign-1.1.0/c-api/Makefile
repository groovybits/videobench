# SPDX-License-Identifier: LGPL-2.1-or-later
PREFIX ?= /usr/local
LIBDIR ?= $(PREFIX)/lib
INCLUDEDIR ?= $(PREFIX)/include
DESTDIR ?=
RUSTC ?= rustc
PKG_CONFIG ?= pkg-config
OUT := ../target/c-api
ABI := 1
VERSION := $(shell sed -n 's/^version = "\(.*\)"/\1/p' ../Cargo.toml | head -n 1)
SOURCES := $(wildcard ../*.rs ../regional/*.rs ../regional/normalize/*.rs ../regional/normalize/program/*.rs)
SYSTEM := $(shell uname -s)

ifeq ($(SYSTEM),Darwin)
    LINK := libframealign.dylib
    SHARED := libframealign.$(ABI).dylib
    LINK_FLAGS := -C link-arg=-Wl,-install_name,@rpath/$(SHARED)
else ifeq ($(SYSTEM),Linux)
    LINK := libframealign.so
    SHARED := libframealign.so.$(ABI)
    LINK_FLAGS := -C link-arg=-Wl,-soname,$(SHARED)
else
    $(error Supported native targets are Darwin and Linux)
endif

.PHONY: all install uninstall check
all: $(OUT)/built

$(OUT)/built: $(SOURCES) ../Cargo.toml Makefile
	mkdir -p $(OUT)
	$(RUSTC) --edition=2021 --crate-name framealign --crate-type=staticlib,cdylib \
	    -O -C panic=unwind $(LINK_FLAGS) --out-dir $(OUT) --print native-static-libs \
	    ../bridge.rs 2>$(OUT)/rust.log || { cat $(OUT)/rust.log >&2; exit 1; }
	grep -q 'native-static-libs:' $(OUT)/rust.log
	touch $@

install: all
	install -d "$(DESTDIR)$(LIBDIR)/pkgconfig" "$(DESTDIR)$(INCLUDEDIR)/framealign"
	install -m 644 include/framealign/framealign.h "$(DESTDIR)$(INCLUDEDIR)/framealign/"
	install -m 644 $(OUT)/libframealign.a "$(DESTDIR)$(LIBDIR)/"
	install -m 755 $(OUT)/$(LINK) "$(DESTDIR)$(LIBDIR)/$(SHARED)"
	ln -sfn $(SHARED) "$(DESTDIR)$(LIBDIR)/$(LINK)"
	sed -e 's|@PREFIX@|$(PREFIX)|g' -e 's|@LIBDIR@|$(LIBDIR)|g' \
	    -e 's|@INCLUDEDIR@|$(INCLUDEDIR)|g' -e 's|@VERSION@|$(VERSION)|g' \
	    -e "s|@PRIVATE@|$$(sed -n 's/^.*native-static-libs: *//p' $(OUT)/rust.log)|g" \
	    libframealign.pc.in > $(OUT)/libframealign.pc
	install -m 644 $(OUT)/libframealign.pc "$(DESTDIR)$(LIBDIR)/pkgconfig/"

uninstall:
	$(RM) "$(DESTDIR)$(INCLUDEDIR)/framealign/framealign.h" \
	    "$(DESTDIR)$(LIBDIR)/libframealign.a" "$(DESTDIR)$(LIBDIR)/$(LINK)" \
	    "$(DESTDIR)$(LIBDIR)/$(SHARED)" "$(DESTDIR)$(LIBDIR)/pkgconfig/libframealign.pc"

check: all
	$(MAKE) install PREFIX="$(abspath $(OUT))/test" LIBDIR="$(abspath $(OUT))/test/lib" \
	    INCLUDEDIR="$(abspath $(OUT))/test/include" DESTDIR=
	PKG_CONFIG="$(PKG_CONFIG)" CC="$(CC)" RUSTC="$(RUSTC)" sh check.sh "$(abspath $(OUT))" "$(VERSION)"
