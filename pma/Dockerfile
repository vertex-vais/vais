# phpMyAdmin für den ApeX-Antwort-Speicher (TiDB Cloud, TLS).
# Login wird im Browser abgefragt – keine Benutzerdaten im Image.
FROM phpmyadmin:5.2-apache

USER root
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates \
  && rm -rf /var/lib/apt/lists/*

COPY config.user.inc.php /etc/phpmyadmin/config.user.inc.php
