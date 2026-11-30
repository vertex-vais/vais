<?php
// TLS zu TiDB Cloud. Anmeldung bleibt im Login-Formular (kein fest hinterlegter Benutzer).
$cfg['Servers'][$i]['ssl'] = true;
$cfg['Servers'][$i]['ssl_verify'] = true;
$cfg['Servers'][$i]['ssl_ca'] = '/etc/ssl/certs/ca-certificates.crt';
$cfg['Servers'][$i]['compress'] = false;
$cfg['Servers'][$i]['hide_db'] = '^(information_schema|mysql|performance_schema|sys|test)$';
$cfg['DefaultLang'] = 'de';
$cfg['Lang'] = 'de';
$cfg['ShowAll'] = true;
$cfg['MaxRows'] = 50;
$cfg['FirstDayOfCalendar'] = 1;
$cfg['AllowArbitraryServer'] = false;
