-- Pagos fijos que se cobran una vez al año (antivirus, seguro, SOAT): due_date guarda el primer cobro y se repite cada año
alter table commitments drop constraint if exists commitments_frequency_check;
alter table commitments add constraint commitments_frequency_check check (frequency in ('mensual','semanal','unico','anual'));
