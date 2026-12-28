// Regenera los CSV de prueba: node tests/fixtures/make-fixtures.js
import { writeFileSync } from 'node:fs';

const write = (name, content) => writeFileSync(new URL(name, import.meta.url), content);

write('comma.csv', `Type,Product,Started Date,Completed Date,Description,Amount,Fee,Currency,State,Balance
CARD_PAYMENT,Current,2027-01-02 09:00:00,2027-01-03 10:00:00,SPOTIFY P1A2B3C4 STOCKHOLM,-10.99,0.00,EUR,COMPLETED,500.00
CARD_PAYMENT,Current,2027-01-04 09:00:00,2027-01-04 10:00:00,Coffee Shop,-2.50,0.00,EUR,COMPLETED,497.50
CARD_PAYMENT,Current,2027-01-04 09:30:00,2027-01-04 10:30:00,Coffee Shop,-2.50,0.00,EUR,COMPLETED,495.00
CARD_PAYMENT,Current,2027-01-05 09:00:00,,"Hotel, Paris",-90.00,0.00,EUR,PENDING,495.00
ATM,Current,2027-01-06 09:00:00,2027-01-06 09:00:00,Cash withdrawal,-50.00,1.00,EUR,COMPLETED,444.00
TOPUP,Current,2027-01-07 09:00:00,2027-01-07 09:00:00,Payroll ACME,"2,000.00",0.00,EUR,COMPLETED,2444.00
`);
write('semicolon-bom.csv', '\ufeffFecha;Concepto;Importe\r\n03/01/2027;Mercadona Valencia;-1.045,20\r\n04/01/2027;"Bar; La Esquina";-12,50\r\n31/02/2027;Fecha mala;-1,00\r\n05/01/2027;Importe malo;abc\r\n');
write('debit-credit.csv', 'Cuenta de prueba\nExportado el 10/01/2027\nFecha;Descripción;Cargo;Abono\n03/01/2027;Alquiler;800,00;\n04/01/2027;Nómina;;2.100,00\n');
write('latin1.csv', Buffer.from('Fecha;Descripción;Importe\n03/01/2027;Peluquería Núñez;-15,00\n', 'latin1'));
